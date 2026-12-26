#!/usr/bin/env python3
"""HSR character checker via UID publik (Mihomo API).

Tahap 1: CLI lokal. Hanya membaca karakter yang dipajang di profil
(showcase), maksimal 8. Tanpa login, tanpa cookie akun.

Contoh:
    python3 checker.py 800000000
    python3 checker.py 800000000 --lang id --skills
    python3 checker.py 800000000 --json
    python3 checker.py 800000000 --refresh
"""

from __future__ import annotations

import argparse
import json
import logging
import math
import os
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import requests

API_BASE = "https://api.mihomo.me/sr_info_parsed"
ASSET_BASE = "https://raw.githubusercontent.com/Mar-7th/StarRailRes/master"
USER_AGENT = "HSRChecker/0.1 (personal CLI; Mihomo community API client)"

CACHE_TTL_SECONDS = 300
REFRESH_COOLDOWN_SECONDS = 60
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
CONNECT_TIMEOUT = 5
READ_TIMEOUT = 15
ALLOWED_LANGS = ("en", "id")

BASE_DIR = Path(__file__).resolve().parent
CACHE_DIR = Path(os.environ.get("HSR_CHECKER_CACHE_DIR", BASE_DIR / "cache"))

logger = logging.getLogger("hsr_checker")

STAT_LABELS_EN = {
    "hp": "HP",
    "atk": "ATK",
    "def": "DEF",
    "spd": "SPD",
    "crit_rate": "CRIT Rate",
    "crit_dmg": "CRIT DMG",
    "break_dmg": "Break Effect",
    "heal_rate": "Outgoing Healing Boost",
    "sp_rate": "Energy Regeneration Rate",
    "effect_hit": "Effect Hit Rate",
    "effect_res": "Effect RES",
    "physical_dmg": "Physical DMG Boost",
    "fire_dmg": "Fire DMG Boost",
    "ice_dmg": "Ice DMG Boost",
    "thunder_dmg": "Lightning DMG Boost",
    "wind_dmg": "Wind DMG Boost",
    "quantum_dmg": "Quantum DMG Boost",
    "imaginary_dmg": "Imaginary DMG Boost",
    "elation_dmg": "Elation DMG",
}

RELIC_SLOTS = {
    "en": {
        1: "Head",
        2: "Hands",
        3: "Body",
        4: "Feet",
        5: "Planar Sphere",
        6: "Link Rope",
    },
    "id": {
        1: "Kepala",
        2: "Tangan",
        3: "Badan",
        4: "Kaki",
        5: "Bola Planar",
        6: "Tali Penghubung",
    },
}


class CheckerError(Exception):
    """Basis error yang pesannya aman ditampilkan ke user."""


class InvalidInputError(CheckerError):
    pass


class UpstreamError(CheckerError):
    def __init__(self, message: str, status_code: int | None = None):
        super().__init__(message)
        self.status_code = status_code


class UpstreamBadRequestError(UpstreamError):
    pass


class PlayerNotFoundError(UpstreamError):
    pass


class UpstreamRateLimitError(UpstreamError):
    def __init__(self, message: str, retry_after: int | None = None):
        super().__init__(message, status_code=429)
        self.retry_after = retry_after


class UpstreamUnavailableError(UpstreamError):
    pass


class InvalidPayloadError(CheckerError):
    pass


def validate_uid(uid: str) -> str:
    uid = str(uid).strip()
    if len(uid) != 9 or not uid.isascii() or not uid.isdigit():
        raise InvalidInputError(
            "UID HSR harus tepat 9 digit angka ASCII, contoh 800000000."
        )
    return uid


def validate_lang(lang: str) -> str:
    lang = str(lang).strip().lower()
    if lang not in ALLOWED_LANGS:
        raise InvalidInputError(
            f"Bahasa '{lang}' tidak didukung. Pilihan: {', '.join(ALLOWED_LANGS)}."
        )
    return lang


def _as_dict(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _as_list(value: Any) -> list:
    return value if isinstance(value, list) else []


def _as_finite_float(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _as_int(value: Any, default: int = 0) -> int:
    number = _as_finite_float(value)
    return int(number) if number is not None else default


def is_valid_profile_payload(data: Any) -> bool:
    if not isinstance(data, dict):
        return False
    player = data.get("player")
    if not isinstance(player, dict) or not player.get("uid"):
        return False
    return isinstance(data.get("characters"), list)


def cache_path(uid: str, lang: str) -> Path:
    return CACHE_DIR / f"mihomo_{uid}_{lang}.json"


def _read_cache(path: Path) -> tuple[dict, float] | None:
    """Baca cache. Cache rusak dianggap tidak ada, bukan crash."""
    try:
        age = time.time() - path.stat().st_mtime
        raw = path.read_bytes()
    except OSError:
        return None
    try:
        data = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        logger.warning("Cache %s rusak, diabaikan.", path.name)
        return None
    if not is_valid_profile_payload(data):
        logger.warning("Cache %s strukturnya tidak valid, diabaikan.", path.name)
        return None
    return data, max(age, 0.0)


def _write_cache(path: Path, data: dict) -> None:
    """Tulis cache secara atomic supaya tidak ada file setengah jadi."""
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp_name = tempfile.mkstemp(
            dir=str(path.parent), prefix=path.name + ".", suffix=".tmp"
        )
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                json.dump(data, handle, ensure_ascii=False)
            os.replace(tmp_name, path)
        except BaseException:
            try:
                os.unlink(tmp_name)
            except OSError:
                pass
            raise
    except OSError as exc:
        logger.warning("Gagal menulis cache: %s", exc)


def _parse_retry_after(value: str | None) -> int | None:
    if value and value.strip().isdigit():
        return int(value.strip())
    return None


def _fetch_upstream(uid: str, lang: str) -> dict:
    url = f"{API_BASE}/{uid}"
    try:
        with requests.get(
            url,
            params={"lang": lang},
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            timeout=(CONNECT_TIMEOUT, READ_TIMEOUT),
            stream=True,
        ) as response:
            status = response.status_code
            if status == 400:
                raise UpstreamBadRequestError(
                    "Mihomo menolak request (400). UID atau bahasa tidak valid.",
                    status_code=400,
                )
            if status == 404:
                raise PlayerNotFoundError(
                    "UID tidak ditemukan di Mihomo (404). "
                    "Cek lagi UID-nya, atau profil belum pernah terindeks.",
                    status_code=404,
                )
            if status == 429:
                retry_after = _parse_retry_after(response.headers.get("Retry-After"))
                pesan = "Kena rate limit Mihomo (429)."
                if retry_after:
                    pesan += f" Coba lagi dalam {retry_after} detik."
                else:
                    pesan += " Tunggu sebentar lalu coba lagi."
                raise UpstreamRateLimitError(pesan, retry_after=retry_after)
            if status >= 500:
                raise UpstreamUnavailableError(
                    f"Mihomo lagi bermasalah atau maintenance (HTTP {status}).",
                    status_code=status,
                )
            if status != 200:
                raise UpstreamError(
                    f"Mihomo mengembalikan HTTP {status}.", status_code=status
                )

            chunks: list[bytes] = []
            total = 0
            for chunk in response.iter_content(chunk_size=64 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_RESPONSE_BYTES:
                    raise InvalidPayloadError(
                        "Respons Mihomo melebihi batas ukuran yang wajar, dibatalkan."
                    )
                chunks.append(chunk)
            body = b"".join(chunks)
    except requests.Timeout as exc:
        raise UpstreamUnavailableError(
            "Request ke Mihomo timeout. Cek koneksi lalu coba lagi."
        ) from exc
    except requests.ConnectionError as exc:
        raise UpstreamUnavailableError(
            "Tidak bisa terhubung ke Mihomo. Cek koneksi internet."
        ) from exc
    except requests.RequestException as exc:
        raise UpstreamUnavailableError(f"Request ke Mihomo gagal: {exc}") from exc

    try:
        data = json.loads(body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise InvalidPayloadError(
            "Respons Mihomo bukan JSON yang valid."
        ) from exc
    if not is_valid_profile_payload(data):
        raise InvalidPayloadError(
            "Struktur data Mihomo tidak seperti yang diharapkan "
            "(player.uid atau characters hilang)."
        )
    return data


def fetch_profile(
    uid: str, lang: str = "en", refresh: bool = False
) -> tuple[dict, dict]:
    """Ambil profil dari cache atau Mihomo.

    Mengembalikan (data, meta). Meta berisi source (cache/upstream/stale),
    cache_age_seconds, cooldown_active, dan stale.
    """
    uid = validate_uid(uid)
    lang = validate_lang(lang)
    path = cache_path(uid, lang)
    cached = _read_cache(path)

    if cached is not None:
        data, age = cached
        if age < CACHE_TTL_SECONDS and not refresh:
            return data, {
                "source": "cache",
                "cache_age_seconds": round(age),
                "cooldown_active": False,
                "stale": False,
            }
        if refresh and age < REFRESH_COOLDOWN_SECONDS:
            return data, {
                "source": "cache",
                "cache_age_seconds": round(age),
                "cooldown_active": True,
                "stale": False,
            }

    try:
        data = _fetch_upstream(uid, lang)
    except (UpstreamRateLimitError, UpstreamUnavailableError, InvalidPayloadError) as exc:
        if cached is not None:
            data, age = cached
            logger.warning("%s Menampilkan cache lama.", exc)
            return data, {
                "source": "stale",
                "cache_age_seconds": round(age),
                "cooldown_active": False,
                "stale": True,
                "stale_reason": str(exc),
            }
        raise
    except UpstreamError as exc:
        # HTTP 424 dari Mihomo: dependensi upstream gagal, bukan salah UID.
        # Perlakukan seperti upstream tidak tersedia supaya cache lama dipakai.
        if exc.status_code == 424 and cached is not None:
            data, age = cached
            logger.warning("%s Menampilkan cache lama.", exc)
            return data, {
                "source": "stale",
                "cache_age_seconds": round(age),
                "cooldown_active": False,
                "stale": True,
                "stale_reason": str(exc),
            }
        raise

    _write_cache(path, data)
    return data, {
        "source": "upstream",
        "cache_age_seconds": 0,
        "cooldown_active": False,
        "stale": False,
    }


def resolve_stat_label(field: str, raw_name: str, lang: str) -> str:
    if lang == "en":
        return STAT_LABELS_EN.get(field, raw_name or field)
    label = (raw_name or "").strip()
    for prefix in ("Base ", "Dasar "):
        if label.startswith(prefix):
            label = label[len(prefix):]
    if label.endswith(" Dasar"):
        label = label[: -len(" Dasar")]
    return label or STAT_LABELS_EN.get(field, field)


def format_percent(value: float) -> str:
    return f"{value * 100:.2f}%"


def format_stat_value(field: str, value: float, percent: bool) -> str:
    if not math.isfinite(value):
        return "?"
    if percent:
        # Mihomo mengirim sp_rate sebagai bonus di atas base 100% in-game.
        # Terverifikasi 26 Desember 2026 di sr_info_parsed: nilai mentah
        # 0.2444 untuk total in-game 124.44%. Kalau schema berubah,
        # cek ulang sebelum mengubah logika ini.
        if field == "sp_rate":
            value = 1.0 + value
        return format_percent(value)
    if field == "spd":
        return f"{value:.3f}"
    if field in ("hp", "atk", "def"):
        return f"{round(value):,}"
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return text or "0"


def format_affix_value(
    field: str, value: float, percent: bool, is_main: bool = False
) -> str:
    """Format main/substat Relic dari value, bukan display yang memotong desimal.

    Flat HP/ATK/DEF di-floor supaya identik dengan tampilan in-game dan
    field display Mihomo (705.6 tampil 705, bukan 706).
    """
    if not math.isfinite(value):
        return "?"
    if percent:
        return format_percent(value)
    if field == "spd":
        return f"{value:.3f}" if is_main else f"{value:.2f}"
    if field in ("hp", "atk", "def"):
        return f"{math.floor(value):,}"
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return text or "0"


def get_character_stats(character: dict, lang: str = "en") -> list[dict]:
    """Total stat karakter. Prioritas statistics, fallback attributes+additions."""
    character = _as_dict(character)
    statistics = _as_list(character.get("statistics"))
    usable = [
        item
        for item in statistics
        if isinstance(item, dict)
        and item.get("field")
        and _as_finite_float(item.get("value")) is not None
    ]
    if usable:
        source_items = [(item, _as_finite_float(item.get("value"))) for item in usable]
    else:
        merged: dict[tuple[str, bool], dict] = {}
        for group in ("attributes", "additions"):
            for item in _as_list(character.get(group)):
                if not isinstance(item, dict) or not item.get("field"):
                    continue
                value = _as_finite_float(item.get("value"))
                if value is None:
                    continue
                key = (str(item["field"]), bool(item.get("percent")))
                if key in merged:
                    merged[key]["value"] += value
                else:
                    merged[key] = {
                        "field": key[0],
                        "name": item.get("name") or key[0],
                        "value": value,
                        "percent": key[1],
                    }
        source_items = [(item, item["value"]) for item in merged.values()]

    def _part_map(group: str) -> dict[tuple[str, bool], float]:
        parts: dict[tuple[str, bool], float] = {}
        for item in _as_list(character.get(group)):
            if not isinstance(item, dict) or not item.get("field"):
                continue
            part_value = _as_finite_float(item.get("value"))
            if part_value is None:
                continue
            key = (str(item["field"]), bool(item.get("percent")))
            parts[key] = parts.get(key, 0.0) + part_value
        return parts

    base_parts = _part_map("attributes")
    bonus_parts = _part_map("additions")

    stats = []
    for item, value in source_items:
        field = str(item.get("field"))
        percent = bool(item.get("percent"))
        stats.append(
            {
                "field": field,
                "name": resolve_stat_label(field, str(item.get("name") or ""), lang),
                "value": value,
                "percent": percent,
                "display": format_stat_value(field, value, percent),
                "icon_url": _icon_url(item.get("icon")),
                "base_display": format_stat_value(
                    field, base_parts.get((field, percent), 0.0), percent),
                "bonus_display": format_stat_value(
                    field, bonus_parts.get((field, percent), 0.0), percent),
            }
        )
    if not any(stat["field"] == "sp_rate" for stat in stats):
        stats.append(
            {
                "field": "sp_rate",
                "name": resolve_stat_label("sp_rate", "", lang),
                "value": 0.0,
                "percent": True,
                "display": format_stat_value("sp_rate", 0.0, True),
                "icon_url": _icon_url("icon/property/IconEnergyRecovery.png"),
                "base_display": "100.00%",
                "bonus_display": "0.00%",
            }
        )
    return stats


def _icon_url(icon: Any) -> str | None:
    if not isinstance(icon, str) or not icon.strip():
        return None
    icon = icon.strip()
    if icon.startswith(("http://", "https://")):
        return icon
    return f"{ASSET_BASE}/{icon.lstrip('/')}"


def _affix_obj(affix: Any, lang: str, is_main: bool = False) -> dict | None:
    affix = _as_dict(affix)
    if not affix:
        return None
    field = str(affix.get("field") or "")
    value = _as_finite_float(affix.get("value"))
    percent = bool(affix.get("percent"))
    return {
        "field": field,
        "name": resolve_stat_label(field, str(affix.get("name") or ""), lang),
        "value": value,
        "percent": percent,
        "display": format_affix_value(field, value, percent, is_main=is_main)
        if value is not None
        else "?",
        "icon_url": _icon_url(affix.get("icon")),
        "count": _as_int(affix.get("count")),
        "step": _as_int(affix.get("step")),
    }


def build_output(data: dict, meta: dict, lang: str) -> dict:
    """Ubah payload Mihomo jadi struktur rapi buat CLI dan --json."""
    player_raw = _as_dict(data.get("player"))
    avatar_raw = player_raw.get("avatar")
    avatar_icon = avatar_raw.get("icon") if isinstance(avatar_raw, dict) else None
    player = {
        "uid": str(player_raw.get("uid") or ""),
        "nickname": str(player_raw.get("nickname") or ""),
        "level": _as_int(player_raw.get("level")),
        "world_level": _as_int(player_raw.get("world_level")),
        "signature": str(player_raw.get("signature") or ""),
        "is_display": bool(player_raw.get("is_display")),
        "avatar_icon": avatar_icon,
        "avatar_icon_url": _icon_url(avatar_icon),
    }

    characters = []
    for char_raw in _as_list(data.get("characters")):
        char = _as_dict(char_raw)
        if not char:
            continue
        path_raw = char.get("path")
        element_raw = char.get("element")
        path = _as_dict(path_raw)
        element = _as_dict(element_raw)

        light_cone = None
        lc_raw = _as_dict(char.get("light_cone"))
        if lc_raw:
            light_cone = {
                "id": lc_raw.get("id"),
                "name": str(lc_raw.get("name") or ""),
                "rarity": _as_int(lc_raw.get("rarity")),
                "rank": _as_int(lc_raw.get("rank"), 1),
                "level": _as_int(lc_raw.get("level")),
                "promotion": _as_int(lc_raw.get("promotion")),
                "icon": lc_raw.get("icon"),
                "icon_url": _icon_url(lc_raw.get("icon")),
                "attributes": [
                    {
                        "field": str(item.get("field") or ""),
                        "name": resolve_stat_label(
                            str(item.get("field") or ""),
                            str(item.get("name") or ""), lang),
                        "display": format_stat_value(
                            str(item.get("field") or ""),
                            _as_finite_float(item.get("value")) or 0.0,
                            bool(item.get("percent"))),
                        "icon_url": _icon_url(item.get("icon")),
                    }
                    for item in _as_list(lc_raw.get("attributes"))
                    if isinstance(item, dict)
                ],
                "properties": [
                    {
                        "field": str(item.get("field") or ""),
                        "name": resolve_stat_label(
                            str(item.get("field") or ""),
                            str(item.get("name") or ""), lang),
                        "display": format_affix_value(
                            str(item.get("field") or ""),
                            _as_finite_float(item.get("value")),
                            bool(item.get("percent"))),
                        "icon_url": _icon_url(item.get("icon")),
                    }
                    for item in _as_list(lc_raw.get("properties"))
                    if isinstance(item, dict)
                ],
            }

        relics = []
        for relic_raw in _as_list(char.get("relics")):
            relic = _as_dict(relic_raw)
            if not relic:
                continue
            slot = _as_int(relic.get("type"))
            relics.append(
                {
                    "id": relic.get("id"),
                    "name": str(relic.get("name") or ""),
                    "set_id": relic.get("set_id"),
                    "set_name": str(relic.get("set_name") or ""),
                    "rarity": _as_int(relic.get("rarity")),
                    "level": _as_int(relic.get("level")),
                    "slot": slot,
                    "slot_name": RELIC_SLOTS.get(lang, RELIC_SLOTS["en"]).get(
                        slot, f"Slot {slot}"
                    ),
                    "icon": relic.get("icon"),
                    "icon_url": _icon_url(relic.get("icon")),
                    "main_affix": _affix_obj(relic.get("main_affix"), lang, is_main=True),
                    "sub_affix": [
                        obj
                        for obj in (
                            _affix_obj(sub, lang)
                            for sub in _as_list(relic.get("sub_affix"))
                        )
                        if obj is not None
                    ],
                }
            )
        relics.sort(key=lambda item: item["slot"])

        relic_sets = []
        for set_raw in _as_list(char.get("relic_sets")):
            relic_set = _as_dict(set_raw)
            if not relic_set:
                continue
            relic_sets.append(
                {
                    "id": relic_set.get("id"),
                    "name": str(relic_set.get("name") or ""),
                    "num": _as_int(relic_set.get("num")),
                    "desc": str(relic_set.get("desc") or ""),
                    "icon_url": _icon_url(relic_set.get("icon")),
                }
            )

        skills = []
        for skill_raw in _as_list(char.get("skills")):
            skill = _as_dict(skill_raw)
            if not skill:
                continue
            skills.append(
                {
                    "id": skill.get("id"),
                    "name": str(skill.get("name") or ""),
                    "level": _as_int(skill.get("level")),
                    "max_level": _as_int(skill.get("max_level")),
                    "type_text": str(skill.get("type_text") or ""),
                    "icon_url": _icon_url(skill.get("icon")),
                    "desc": str(skill.get("simple_desc") or ""),
                }
            )

        skill_trees = []
        for node_raw in _as_list(char.get("skill_trees")):
            node = _as_dict(node_raw)
            if not node:
                continue
            skill_trees.append(
                {
                    "id": node.get("id"),
                    "level": _as_int(node.get("level")),
                    "max_level": _as_int(node.get("max_level")),
                    "anchor": str(node.get("anchor") or ""),
                    "parent": node.get("parent"),
                    "icon_url": _icon_url(node.get("icon")),
                }
            )

        characters.append(
            {
                "id": char.get("id"),
                "name": str(char.get("name") or ""),
                "rarity": _as_int(char.get("rarity")),
                "rank": _as_int(char.get("rank")),
                "rank_icon_urls": [
                    _icon_url(icon) for icon in _as_list(char.get("rank_icons"))
                ],
                "level": _as_int(char.get("level")),
                "promotion": _as_int(char.get("promotion")),
                "path": str(path.get("name") or path_raw or ""),
                "element": str(element.get("name") or element_raw or ""),
                "element_icon": element.get("icon"),
                "element_icon_url": _icon_url(element.get("icon")),
                "path_icon": path.get("icon"),
                "path_icon_url": _icon_url(path.get("icon")),
                "icon": char.get("icon"),
                "icon_url": _icon_url(char.get("icon")),
                "preview": char.get("preview"),
                "preview_url": _icon_url(char.get("preview")),
                "portrait": char.get("portrait"),
                "portrait_url": _icon_url(char.get("portrait")),
                "light_cone": light_cone,
                "stats": get_character_stats(char, lang),
                "relics": relics,
                "relic_sets": relic_sets,
                "skills": skills,
                "skill_trees": skill_trees,
            }
        )

    return {"player": player, "characters": characters, "meta": {**meta, "lang": lang}}


def filter_characters(output: dict, query: str) -> list[dict]:
    """Filter karakter berdasarkan potongan nama, tidak peka huruf besar."""
    needle = query.strip().lower()
    if not needle:
        return list(output["characters"])
    return [
        char for char in output["characters"] if needle in char["name"].lower()
    ]


def render_text(
    output: dict, show_skills: bool = False, verbose: bool = False
) -> str:
    player = output["player"]
    meta = output["meta"]
    lines: list[str] = []

    lines.append(f"{player['nickname']} (UID {player['uid']})")
    lines.append(
        f"Trailblaze Level {player['level']} | Equilibrium Level {player['world_level']}"
    )
    if player["signature"]:
        lines.append(f"Bio: {player['signature']}")
    if meta.get("source") == "cache":
        lines.append(f"Sumber: cache lokal, umur {meta.get('cache_age_seconds', 0)} detik.")
    elif meta.get("source") == "stale":
        lines.append(
            f"Sumber: cache lama, umur {meta.get('cache_age_seconds', 0)} detik "
            f"(upstream gagal: {meta.get('stale_reason', '')})."
        )
    else:
        lines.append("Sumber: Mihomo, baru diambil.")
    if meta.get("cooldown_active"):
        lines.append(
            f"Refresh ditahan cooldown {REFRESH_COOLDOWN_SECONDS} detik, "
            "menampilkan cache yang masih segar."
        )
    if not player["is_display"]:
        lines.append(
            "Peringatan: detail karakter di profil game tampak mati "
            "(is_display false). Aktifkan tampilan detail karakter di profil "
            "in-game supaya build terbaca lengkap."
        )

    if not output["characters"]:
        lines.append("")
        lines.append(
            "Tidak ada karakter showcase yang terbaca. "
            "Pasang karakter di profil in-game lalu coba lagi nanti."
        )
        return "\n".join(lines)

    for char in output["characters"]:
        lines.append("")
        lines.append("=" * 60)
        lines.append(
            f"{char['name']} | Lv {char['level']} | E{char['rank']} | "
            f"{char['element']} | {char['path']}"
        )
        lc = char["light_cone"]
        if lc:
            lines.append(
                f"Light Cone: {lc['name']} Lv {lc['level']} S{lc['rank']}"
            )
        else:
            lines.append("Light Cone: tidak ada")

        lines.append("Stats:")
        for stat in char["stats"]:
            lines.append(f"  {stat['name']}: {stat['display']}")

        if char["relic_sets"]:
            lines.append("Relic Sets:")
            if verbose:
                for relic_set in char["relic_sets"]:
                    lines.append(f"  {relic_set['name']} ({relic_set['num']}pc)")
                    if relic_set["desc"]:
                        lines.append(f"    {relic_set['desc']}")
            else:
                grouped: dict[str, list[int]] = {}
                for relic_set in char["relic_sets"]:
                    grouped.setdefault(relic_set["name"], []).append(
                        relic_set["num"]
                    )
                for name, nums in grouped.items():
                    pcs = ", ".join(f"{num}pc" for num in sorted(set(nums)))
                    lines.append(f"  {name} ({pcs})")

        lines.append("Relics:")
        if not char["relics"]:
            lines.append("  tidak ada")
        for relic in char["relics"]:
            main = relic["main_affix"]
            main_text = f"{main['name']} {main['display']}" if main else "?"
            lines.append(
                f"  [{relic['slot_name']}] {relic['name']} +{relic['level']} "
                f"({relic['set_name']})"
            )
            lines.append(f"    Main: {main_text}")
            for sub in relic["sub_affix"]:
                roll = f" x{sub['count']}" if sub["count"] else ""
                lines.append(f"    Sub: {sub['name']} {sub['display']}{roll}")

        if show_skills and char["skills"]:
            lines.append("Skills:")
            for skill in char["skills"]:
                type_text = f" ({skill['type_text']})" if skill["type_text"] else ""
                lines.append(
                    f"  {skill['name']}{type_text}: "
                    f"Lv {skill['level']}/{skill['max_level']}"
                )

    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Cek karakter showcase Honkai: Star Rail via UID publik."
    )
    parser.add_argument("uid", help="UID HSR, tepat 9 digit")
    parser.add_argument(
        "--lang",
        default="en",
        choices=ALLOWED_LANGS,
        help="Bahasa data dari Mihomo (default: en)",
    )
    parser.add_argument(
        "--refresh",
        action="store_true",
        help=f"Abaikan cache segar, tetap kena cooldown {REFRESH_COOLDOWN_SECONDS} detik",
    )
    parser.add_argument(
        "--skills",
        action="store_true",
        help="Tampilkan level Skill dan Trace",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Output JSON terstruktur, bukan teks",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Tampilkan deskripsi efek Relic Sets lengkap",
    )
    parser.add_argument(
        "--char",
        metavar="NAMA",
        help='Filter satu karakter berdasarkan potongan nama, contoh --char "firefly"',
    )
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.WARNING, format="%(message)s", stream=sys.stderr)

    try:
        uid = validate_uid(args.uid)
        lang = validate_lang(args.lang)
    except InvalidInputError as exc:
        print(f"[INPUT ERROR] {exc}", file=sys.stderr)
        return 2

    try:
        data, meta = fetch_profile(uid, lang, refresh=args.refresh)
    except InvalidInputError as exc:
        print(f"[INPUT ERROR] {exc}", file=sys.stderr)
        return 2
    except PlayerNotFoundError as exc:
        print(f"[NOT FOUND] {exc}", file=sys.stderr)
        return 1
    except UpstreamRateLimitError as exc:
        print(f"[RATE LIMIT] {exc}", file=sys.stderr)
        return 1
    except InvalidPayloadError as exc:
        print(f"[DATA ERROR] {exc}", file=sys.stderr)
        return 1
    except UpstreamError as exc:
        print(f"[UPSTREAM ERROR] {exc}", file=sys.stderr)
        return 1

    output = build_output(data, meta, lang)
    if args.char:
        filtered = filter_characters(output, args.char)
        if not filtered:
            available = ", ".join(char["name"] for char in output["characters"])
            print(
                f"[INPUT ERROR] Karakter '{args.char}' tidak ada di showcase. "
                f"Yang tersedia: {available}",
                file=sys.stderr,
            )
            return 2
        output = {**output, "characters": filtered}
    if args.json:
        print(json.dumps(output, ensure_ascii=False, indent=2, allow_nan=False))
    else:
        print(
            render_text(
                output, show_skills=args.skills, verbose=args.verbose
            )
        )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except BrokenPipeError:
        devnull = os.open(os.devnull, os.O_WRONLY)
        os.dup2(devnull, sys.stdout.fileno())
        os._exit(0)
