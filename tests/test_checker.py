"""Unit dan mock test checker.py. Jalan tanpa jaringan.

Jalankan dari folder proyek:
    python3 -m unittest discover -s tests -v
"""

import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import checker


def sample_payload():
    return {
        "player": {
            "uid": "800000000",
            "nickname": "Tester",
            "level": 70,
            "world_level": 6,
            "signature": "halo",
            "is_display": True,
            "avatar": {"id": "8001", "name": "Tester", "icon": "icon/avatar/8001.png"},
        },
        "characters": [
            {
                "id": "1001",
                "name": "March 7th",
                "rarity": 4,
                "rank": 6,
                "level": 80,
                "promotion": 6,
                "path": {"name": "Preservation", "icon": "icon/path/Preservation.png"},
                "element": {"name": "Ice", "icon": "icon/element/Ice.png"},
                "icon": "icon/character/1001.png",
                "preview": "image/character_preview/1001.png",
                "portrait": "image/character_portrait/1001.png",
                "rank_icons": ["icon/skill/1001_rank1.png", "icon/skill/1001_rank2.png"],
                "light_cone": {
                    "id": "21001",
                    "name": "Day One of My New Life",
                    "rarity": 4,
                    "rank": 5,
                    "level": 80,
                    "promotion": 6,
                    "icon": "icon/light_cone/21001.png",
                    "attributes": [{"field": "hp", "name": "HP", "value": 953, "percent": False, "icon": "icon/property/IconMaxHP.png"}],
                    "properties": [{"field": "crit_rate", "name": "CRIT Rate", "value": 0.12, "percent": True, "icon": "icon/property/IconCriticalChance.png"}],
                },
                "statistics": [
                    {"field": "hp", "name": "HP", "value": 7554.501, "percent": False, "icon": "icon/property/IconMaxHP.png"},
                    {"field": "spd", "name": "SPD", "value": 133.334, "percent": False},
                    {
                        "field": "crit_rate",
                        "name": "CRIT Rate",
                        "value": 0.324,
                        "percent": True,
                    },
                    {
                        "field": "elation_dmg",
                        "name": "Elation DMG",
                        "value": 0.12,
                        "percent": True,
                    },
                ],
                "attributes": [
                    {"field": "hp", "name": "Base HP", "value": 1000, "percent": False}
                ],
                "additions": [
                    {"field": "hp", "name": "HP", "value": 500, "percent": False}
                ],
                "relics": [
                    {
                        "id": "61011",
                        "name": "Knight's Forgiving Casque",
                        "set_id": "101",
                        "set_name": "Knight of Purity Palace",
                        "rarity": 5,
                        "level": 15,
                        "type": 1,
                        "icon": "icon/relic/101_1.png",
                        "main_affix": {
                            "field": "hp",
                            "name": "HP",
                            "value": 705.6,
                            "percent": False,
                            "display": "705",
                            "icon": "icon/property/IconMaxHP.png",
                        },
                        "sub_affix": [
                            {
                                "field": "spd",
                                "name": "SPD",
                                "value": 6.9,
                                "percent": False,
                                "display": "6",
                                "count": 3,
                                "step": 2,
                                "icon": "icon/property/IconSpeed.png",
                            }
                        ],
                    },
                    {
                        "id": "61014",
                        "name": "Knight's Silent Oath Ring",
                        "set_id": "101",
                        "set_name": "Knight of Purity Palace",
                        "rarity": 5,
                        "level": 15,
                        "type": "4",
                        "icon": "icon/relic/101_4.png",
                        "main_affix": {
                            "field": "spd",
                            "name": "SPD",
                            "value": 25.032,
                            "percent": False,
                            "display": "25",
                        },
                        "sub_affix": [],
                    },
                ],
                "relic_sets": [
                    {
                        "id": "101",
                        "name": "Knight of Purity Palace",
                        "num": 2,
                        "desc": "Increases DEF by 15%.",
                        "icon": "icon/relic/101.png",
                    }
                ],
                "skills": [
                    {
                        "id": "100101",
                        "name": "Frigid Cold Arrow",
                        "level": 6,
                        "max_level": 6,
                        "type_text": "Basic ATK",
                        "icon": "icon/skill/1001_basic_atk.png",
                        "simple_desc": "Deals Ice DMG.",
                    }
                ],
                "skill_trees": [{"id": "1001101", "level": 1, "max_level": 1, "anchor": "Point06", "parent": None, "icon": "icon/skill/1001_skilltree1.png"}],
            }
        ],
    }


class FakeResponse:
    def __init__(self, status_code=200, payload=None, body=None, headers=None):
        self.status_code = status_code
        self.headers = headers or {}
        if body is not None:
            self._body = body
        else:
            self._body = json.dumps(payload).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def iter_content(self, chunk_size=65536):
        for start in range(0, len(self._body), chunk_size):
            yield self._body[start : start + chunk_size]


class ValidateTest(unittest.TestCase):
    def test_uid_valid(self):
        self.assertEqual(checker.validate_uid(" 800000000 "), "800000000")

    def test_uid_invalid(self):
        for uid in ("80000000", "8000000000", "80000000a", "٨٠٠٠٠٠٠٠٠", ""):
            with self.assertRaises(checker.InvalidInputError):
                checker.validate_uid(uid)

    def test_lang(self):
        self.assertEqual(checker.validate_lang(" ID "), "id")
        with self.assertRaises(checker.InvalidInputError):
            checker.validate_lang("jp")


class FormatTest(unittest.TestCase):
    def test_spd_tiga_desimal(self):
        self.assertEqual(checker.format_stat_value("spd", 133.334, False), "133.334")
        self.assertEqual(checker.format_stat_value("spd", 133.331, False), "133.331")

    def test_persen_dan_flat(self):
        self.assertEqual(checker.format_stat_value("crit_rate", 0.324, True), "32.40%")
        self.assertEqual(checker.format_stat_value("hp", 7554.501, False), "7,555")

    def test_nan_inf_tidak_crash(self):
        self.assertEqual(checker.format_stat_value("hp", float("nan"), False), "?")
        self.assertEqual(checker.format_stat_value("hp", float("inf"), False), "?")

    def test_affix_dari_value_bukan_display(self):
        self.assertEqual(
            checker.format_affix_value("spd", 25.032, False, is_main=True),
            "25.032",
        )
        self.assertEqual(checker.format_affix_value("spd", 6.9, False), "6.90")

    def test_flat_affix_floor(self):
        self.assertEqual(checker.format_affix_value("hp", 705.6, False), "705")
        self.assertEqual(checker.format_affix_value("atk", 352.8, False), "352")

    def test_persen_selalu_dua_desimal(self):
        self.assertEqual(checker.format_percent(0.26), "26.00%")
        self.assertEqual(checker.format_percent(0.229), "22.90%")

    def test_err_total_tambah_base(self):
        self.assertEqual(
            checker.format_stat_value("sp_rate", 0.24439401, True), "124.44%"
        )
        self.assertEqual(checker.format_stat_value("sp_rate", 0.0, True), "100.00%")
        # Affix ERR tetap bonus saja, tanpa base.
        self.assertEqual(
            checker.format_affix_value("sp_rate", 0.1944, True), "19.44%"
        )


class StatsTest(unittest.TestCase):
    def test_statistics_prioritas(self):
        char = sample_payload()["characters"][0]
        stats = checker.get_character_stats(char, "en")
        hp = next(item for item in stats if item["field"] == "hp")
        self.assertAlmostEqual(hp["value"], 7554.501)
        elation = next(item for item in stats if item["field"] == "elation_dmg")
        self.assertEqual(elation["name"], "Elation DMG")

    def test_fallback_percent_tidak_dicampur(self):
        char = {
            "statistics": [{"field": "hp", "name": "HP", "value": "rusak"}],
            "attributes": [
                {"field": "hp", "name": "Base HP", "value": 2000, "percent": False}
            ],
            "additions": [
                {"field": "hp", "name": "HP", "value": 0.43, "percent": True}
            ],
        }
        stats = checker.get_character_stats(char, "en")
        self.assertEqual(len([s for s in stats if s["field"] == "hp"]), 2)
        values = sorted(
            item["value"] for item in stats if item["field"] == "hp"
        )
        self.assertEqual(values, [0.43, 2000.0])

    def test_err_base_disuntik_kalau_tidak_ada(self):
        char = sample_payload()["characters"][0]
        stats = checker.get_character_stats(char, "en")
        sp = next(item for item in stats if item["field"] == "sp_rate")
        self.assertEqual(sp["value"], 0.0)
        self.assertEqual(sp["display"], "100.00%")

    def test_label_id_ikut_api(self):
        self.assertEqual(
            checker.resolve_stat_label("hp", "HP Dasar", "id"), "HP"
        )
        self.assertEqual(
            checker.resolve_stat_label("atk", "Base ATK", "id"), "ATK"
        )


class FetchTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old_cache_dir = checker.CACHE_DIR
        checker.CACHE_DIR = Path(self.tmp.name)

    def tearDown(self):
        checker.CACHE_DIR = self.old_cache_dir
        self.tmp.cleanup()

    def test_fetch_upstream_lalu_cache(self):
        payload = sample_payload()
        with mock.patch.object(
            checker.requests, "get", return_value=FakeResponse(payload=payload)
        ) as get:
            data, meta = checker.fetch_profile("800000000", "en")
            self.assertEqual(meta["source"], "upstream")
            self.assertEqual(data["player"]["nickname"], "Tester")
            data2, meta2 = checker.fetch_profile("800000000", "en")
            self.assertEqual(meta2["source"], "cache")
            self.assertEqual(get.call_count, 1)

    def test_refresh_kena_cooldown(self):
        payload = sample_payload()
        with mock.patch.object(
            checker.requests, "get", return_value=FakeResponse(payload=payload)
        ) as get:
            checker.fetch_profile("800000000", "en")
            _, meta = checker.fetch_profile("800000000", "en", refresh=True)
            self.assertTrue(meta["cooldown_active"])
            self.assertEqual(get.call_count, 1)

    def test_cache_biner_rusak_tidak_crash(self):
        path = checker.cache_path("800000000", "en")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\xff\xfe\x00rusak")
        payload = sample_payload()
        with mock.patch.object(
            checker.requests, "get", return_value=FakeResponse(payload=payload)
        ):
            data, meta = checker.fetch_profile("800000000", "en")
        self.assertEqual(meta["source"], "upstream")
        self.assertEqual(data["player"]["uid"], "800000000")

    def test_cache_kosong_ditolak(self):
        path = checker.cache_path("800000000", "en")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("{}", encoding="utf-8")
        with mock.patch.object(
            checker.requests,
            "get",
            return_value=FakeResponse(payload=sample_payload()),
        ):
            _, meta = checker.fetch_profile("800000000", "en")
        self.assertEqual(meta["source"], "upstream")

    def test_error_mapping(self):
        kasus = [
            (400, checker.UpstreamBadRequestError),
            (404, checker.PlayerNotFoundError),
            (503, checker.UpstreamUnavailableError),
        ]
        for status, error_type in kasus:
            with mock.patch.object(
                checker.requests, "get", return_value=FakeResponse(status_code=status)
            ):
                with self.assertRaises(error_type):
                    checker.fetch_profile("800000000", "en")

    def test_rate_limit_retry_after(self):
        with mock.patch.object(
            checker.requests,
            "get",
            return_value=FakeResponse(status_code=429, headers={"Retry-After": "42"}),
        ):
            with self.assertRaises(checker.UpstreamRateLimitError) as ctx:
                checker.fetch_profile("800000000", "en")
        self.assertEqual(ctx.exception.retry_after, 42)

    def test_body_terlalu_besar(self):
        body = b"x" * (checker.MAX_RESPONSE_BYTES + 1)
        with mock.patch.object(
            checker.requests, "get", return_value=FakeResponse(body=body)
        ):
            with self.assertRaises(checker.InvalidPayloadError):
                checker.fetch_profile("800000000", "en")

    def test_json_rusak(self):
        with mock.patch.object(
            checker.requests, "get", return_value=FakeResponse(body=b"bukan json")
        ):
            with self.assertRaises(checker.InvalidPayloadError):
                checker.fetch_profile("800000000", "en")

    def test_stale_fallback_saat_upstream_down(self):
        path = checker.cache_path("800000000", "en")
        checker._write_cache(path, sample_payload())
        lama = time.time() - checker.CACHE_TTL_SECONDS - 10
        import os

        os.utime(path, (lama, lama))
        with mock.patch.object(
            checker.requests, "get", return_value=FakeResponse(status_code=503)
        ):
            data, meta = checker.fetch_profile("800000000", "en")
        self.assertEqual(meta["source"], "stale")
        self.assertTrue(meta["stale"])
        self.assertEqual(data["player"]["nickname"], "Tester")


class OutputTest(unittest.TestCase):
    def test_build_output_lengkap(self):
        output = checker.build_output(
            sample_payload(), {"source": "upstream", "cache_age_seconds": 0}, "en"
        )
        self.assertEqual(output["player"]["world_level"], 6)
        self.assertEqual(output["player"]["avatar_icon"], "icon/avatar/8001.png")
        self.assertTrue(
            output["player"]["avatar_icon_url"].endswith("/icon/avatar/8001.png")
        )
        char = output["characters"][0]
        self.assertEqual(char["light_cone"]["rank"], 5)
        self.assertEqual(char["relics"][0]["slot_name"], "Head")
        self.assertEqual(char["relics"][1]["slot_name"], "Feet")
        sub = char["relics"][0]["sub_affix"][0]
        self.assertEqual(sub["count"], 3)
        self.assertEqual(sub["display"], "6.90")
        self.assertTrue(char["icon_url"].startswith("https://raw.githubusercontent.com/"))
        self.assertTrue(char["preview_url"].endswith("/image/character_preview/1001.png"))
        self.assertTrue(char["portrait_url"].endswith("/image/character_portrait/1001.png"))
        self.assertTrue(char["element_icon_url"].endswith("/icon/element/Ice.png"))
        self.assertTrue(char["path_icon_url"].endswith("/icon/path/Preservation.png"))
        self.assertTrue(char["rank_icon_urls"][0].endswith("/icon/skill/1001_rank1.png"))
        self.assertEqual(char["light_cone"]["attributes"][0]["display"], "953")
        self.assertTrue(char["light_cone"]["attributes"][0]["icon_url"].endswith("IconMaxHP.png"))
        self.assertEqual(char["light_cone"]["properties"][0]["display"], "12.00%")
        self.assertTrue(char["stats"][0]["icon_url"].endswith("IconMaxHP.png"))
        self.assertEqual(char["stats"][0]["base_display"], "1,000")
        self.assertEqual(char["stats"][0]["bonus_display"], "500")
        self.assertTrue(char["relics"][0]["main_affix"]["icon_url"].endswith("IconMaxHP.png"))
        self.assertTrue(sub["icon_url"].endswith("IconSpeed.png"))
        self.assertTrue(char["relic_sets"][0]["icon_url"].endswith("/icon/relic/101.png"))
        self.assertEqual(char["skills"][0]["desc"], "Deals Ice DMG.")
        self.assertTrue(char["skills"][0]["icon_url"].endswith("1001_basic_atk.png"))
        self.assertEqual(char["skill_trees"][0]["anchor"], "Point06")
        self.assertTrue(char["skill_trees"][0]["icon_url"].endswith("1001_skilltree1.png"))
        json.dumps(output, allow_nan=False)

    def test_guard_schema_aneh(self):
        payload = sample_payload()
        payload["characters"][0]["element"] = "Ice"
        payload["characters"][0]["path"] = "Preservation"
        payload["characters"][0]["relics"][0]["type"] = "aneh"
        payload["characters"][0]["relics"][0]["main_affix"] = "rusak"
        output = checker.build_output(payload, {"source": "cache"}, "id")
        text = checker.render_text(output, show_skills=True)
        self.assertIn("March 7th", text)
        self.assertIn("Frigid Cold Arrow", text)

    def test_render_text_isi_penting(self):
        output = checker.build_output(
            sample_payload(),
            {"source": "cache", "cache_age_seconds": 12, "cooldown_active": True},
            "en",
        )
        text = checker.render_text(output)
        self.assertIn("SPD: 133.334", text)
        self.assertIn("Knight of Purity Palace (2pc)", text)
        self.assertNotIn("Increases DEF by 15%.", text)
        self.assertIn("cooldown", text)


    def test_render_verbose_deskripsi_set(self):
        output = checker.build_output(
            sample_payload(), {"source": "cache", "cache_age_seconds": 1}, "en"
        )
        text = checker.render_text(output, verbose=True)
        self.assertIn("Increases DEF by 15%.", text)

    def test_filter_characters(self):
        output = checker.build_output(
            sample_payload(), {"source": "cache"}, "en"
        )
        self.assertEqual(len(checker.filter_characters(output, "march")), 1)
        self.assertEqual(len(checker.filter_characters(output, "MARCH 7")), 1)
        self.assertEqual(checker.filter_characters(output, "firefly"), [])


    def test_stale_saat_424(self):
        with tempfile.TemporaryDirectory() as tmp:
            cache_dir = Path(tmp)
            with mock.patch.object(checker, "CACHE_DIR", cache_dir):
                checker._write_cache(
                    checker.cache_path("800000000", "en"), sample_payload())
                old = time.time() - 1000
                os.utime(checker.cache_path("800000000", "en"), (old, old))
                with mock.patch.object(
                    checker, "_fetch_upstream",
                    side_effect=checker.UpstreamError("gagal", 424),
                ):
                    data, meta = checker.fetch_profile("800000000")
                self.assertEqual(meta["source"], "stale")
                self.assertTrue(meta["stale"])


if __name__ == "__main__":
    unittest.main()
