#!/usr/bin/env python3
"""Server API & Web UI lokal untuk HSR Character Checker (Tahap 2).

Jalankan dari folder proyek:
    uvicorn server:app --host 127.0.0.1 --port 8000
"""

from __future__ import annotations

import hmac
import logging
import math
import os
import threading
import time
from collections import deque
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from checker import (
    CACHE_TTL_SECONDS,
    REFRESH_COOLDOWN_SECONDS,
    CheckerError,
    InvalidInputError,
    InvalidPayloadError,
    PlayerNotFoundError,
    UpstreamBadRequestError,
    UpstreamError,
    UpstreamRateLimitError,
    UpstreamUnavailableError,
    build_output,
    fetch_profile,
    filter_characters,
    validate_lang,
    validate_uid,
)

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logging.getLogger("hsr_checker").setLevel(logging.WARNING)
logger = logging.getLogger("hsr_checker_api")


def _parse_positive_int_env(name: str, default: int) -> int:
    raw = os.environ.get(name, str(default)).strip()
    try:
        value = int(raw)
    except ValueError as exc:
        raise RuntimeError(f"Env {name} harus integer, dapat: '{raw}'.") from exc
    if value <= 0:
        raise RuntimeError(f"Env {name} harus > 0, dapat: {value}.")
    return value


ENV_MODE = os.environ.get("HSR_CHECKER_ENV", "local").strip().lower()
if ENV_MODE not in {"local", "production"}:
    raise RuntimeError("HSR_CHECKER_ENV hanya boleh 'local' atau 'production'.")

API_KEY = os.environ.get("HSR_CHECKER_API_KEY", "").strip()
if ENV_MODE == "production" and not API_KEY:
    raise RuntimeError("HSR_CHECKER_ENV=production wajib menyetel HSR_CHECKER_API_KEY.")
API_KEY_BYTES = API_KEY.encode("utf-8") if API_KEY else b""

RATE_LIMIT_MAX = _parse_positive_int_env("HSR_CHECKER_RATE_LIMIT_MAX", 30)
RATE_LIMIT_WINDOW = _parse_positive_int_env("HSR_CHECKER_RATE_LIMIT_WINDOW", 60)

_default_hosts = (
    "127.0.0.1,localhost"
    if ENV_MODE == "production"
    else "127.0.0.1,localhost,testserver"
)
ALLOWED_HOSTS = {
    h.strip().lower()
    for h in os.environ.get("HSR_CHECKER_ALLOWED_HOSTS", _default_hosts).split(",")
    if h.strip()
}
if not ALLOWED_HOSTS:
    raise RuntimeError("HSR_CHECKER_ALLOWED_HOSTS tidak boleh kosong.")

CSP_STRICT = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self'; "
    "img-src 'self' https://raw.githubusercontent.com; "
    "connect-src 'self' https://raw.githubusercontent.com; "
    "base-uri 'none'; "
    "form-action 'self'; "
    "frame-ancestors 'none'; "
    "object-src 'none'"
)
DOCS_PATHS = {"/docs", "/docs/oauth2-redirect", "/redoc", "/openapi.json"}

_rate_lock = threading.Lock()
_rate_hits: deque[float] = deque()

_inflight_guard = threading.Lock()
_inflight_locks: dict[str, tuple[threading.Lock, int]] = {}


@contextmanager
def key_lock(cache_key: str):
    """Reference-counted lock per UID+lang tanpa tabrakan slot dan tanpa leak."""
    with _inflight_guard:
        entry = _inflight_locks.get(cache_key)
        if entry is None:
            lock = threading.Lock()
            _inflight_locks[cache_key] = (lock, 1)
        else:
            lock, count = entry
            _inflight_locks[cache_key] = (lock, count + 1)
    try:
        with lock:
            yield
    finally:
        with _inflight_guard:
            cur_lock, cur_count = _inflight_locks[cache_key]
            if cur_count <= 1:
                del _inflight_locks[cache_key]
            else:
                _inflight_locks[cache_key] = (cur_lock, cur_count - 1)


def error_response(
    status: int,
    code: str,
    message: str,
    retry_after: int | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    merged_headers = dict(headers) if headers else {}
    if retry_after is not None:
        merged_headers["Retry-After"] = str(retry_after)
    return JSONResponse(
        status_code=status,
        content={
            "error": {
                "code": code,
                "message": message,
                "status": status,
                "retry_after": retry_after,
            }
        },
        headers=merged_headers or None,
    )


def _extract_hostname(host_header: str) -> str | None:
    try:
        parsed = urlparse(f"//{host_header}")
    except ValueError:
        return None
    if parsed.path or parsed.query or parsed.fragment or not parsed.hostname:
        return None
    return parsed.hostname.lower()


def check_local_rate_limit() -> None:
    """Rate limit global sederhana untuk mencegah loop bug frontend/spam lokal."""
    now = time.monotonic()
    cutoff = now - RATE_LIMIT_WINDOW
    with _rate_lock:
        while _rate_hits and _rate_hits[0] <= cutoff:
            _rate_hits.popleft()
        if len(_rate_hits) >= RATE_LIMIT_MAX:
            retry_after = max(1, math.ceil(RATE_LIMIT_WINDOW - (now - _rate_hits[0])))
            raise HTTPException(
                status_code=429,
                detail={
                    "code": "local_rate_limit",
                    "message": (
                        f"Terlalu banyak request lokal ({RATE_LIMIT_MAX} req/{RATE_LIMIT_WINDOW} dtk). "
                        f"Coba lagi dalam {retry_after} detik."
                    ),
                    "retry_after": retry_after,
                },
                headers={"Retry-After": str(retry_after)},
            )
        _rate_hits.append(now)


def verify_api_key(x_api_key: str | None = Header(default=None)) -> None:
    """Opsional di env local, wajib di env production."""
    if not API_KEY_BYTES:
        return
    if not x_api_key or not hmac.compare_digest(x_api_key.encode("utf-8"), API_KEY_BYTES):
        raise HTTPException(
            status_code=401,
            detail={
                "code": "unauthorized",
                "message": "API key tidak valid atau tidak disertakan.",
            },
        )


is_prod = ENV_MODE == "production"
app = FastAPI(
    title="HSR Checker Local API",
    docs_url=None if is_prod else "/docs",
    redoc_url=None if is_prod else "/redoc",
    openapi_url=None if is_prod else "/openapi.json",
)


def _add_security_headers(response: Response, path: str) -> Response:
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    if path not in DOCS_PATHS:
        response.headers["Content-Security-Policy"] = CSP_STRICT
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    elif not is_prod and (path == "/" or path.startswith("/static/")):
        response.headers["Cache-Control"] = "no-cache"
    return response


@app.middleware("http")
async def security_and_cache_middleware(request: Request, call_next):
    path = request.url.path
    host_header = request.headers.get("host", "")
    hostname = _extract_hostname(host_header)
    if hostname is None or hostname not in ALLOWED_HOSTS:
        return _add_security_headers(error_response(403, "request_blocked", "Host header tidak diizinkan."), path)

    if path.startswith("/api/"):
        sec_fetch_site = request.headers.get("sec-fetch-site", "").strip().lower()
        if sec_fetch_site == "cross-site":
            return _add_security_headers(error_response(403, "request_blocked", "Request cross-site ke API lokal ditolak."), path)
        origin = request.headers.get("origin")
        if origin is not None:
            if origin.strip().lower() == "null":
                return _add_security_headers(error_response(403, "request_blocked", "Origin tidak valid."), path)
            parsed_origin = urlparse(origin.strip())
            if (
                parsed_origin.scheme != request.url.scheme
                or parsed_origin.netloc.lower() != host_header.lower()
            ):
                return _add_security_headers(error_response(403, "request_blocked", "Origin tidak cocok dengan host lokal."), path)

    response = await call_next(request)
    return _add_security_headers(response, path)


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(_request: Request, exc: StarletteHTTPException):
    if isinstance(exc.detail, dict) and "code" in exc.detail:
        return error_response(
            exc.status_code,
            str(exc.detail["code"]),
            str(exc.detail.get("message", "Terjadi kesalahan.")),
            retry_after=exc.detail.get("retry_after"),
            headers=dict(exc.headers) if exc.headers else None,
        )
    status_codes = {
        401: "unauthorized",
        403: "request_blocked",
        404: "not_found",
        429: "rate_limited",
    }
    return error_response(
        exc.status_code,
        status_codes.get(exc.status_code, "http_error"),
        str(exc.detail),
        headers=dict(exc.headers) if exc.headers else None,
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(_request: Request, _exc: RequestValidationError):
    return error_response(
        422,
        "invalid_query",
        "Parameter query tidak valid. Contoh: ?lang=en&refresh=false",
    )


@app.get("/health")
async def health() -> dict:
    return {
        "status": "ok",
        "service": "hsr-checker",
        "env": ENV_MODE,
        "cache_ttl_seconds": CACHE_TTL_SECONDS,
        "refresh_cooldown_seconds": REFRESH_COOLDOWN_SECONDS,
    }


@app.get("/favicon.ico", include_in_schema=False)
async def favicon() -> Response:
    return Response(status_code=204)


@app.get("/about", include_in_schema=False)
def serve_about() -> FileResponse:
    return FileResponse(STATIC_DIR / "about.html", media_type="text/html")


@app.get("/")
@app.get("/uid/{uid}")
@app.get("/UID/{uid}")
def serve_index(uid: str | None = None) -> FileResponse:
    index_file = STATIC_DIR / "index.html"
    if not index_file.is_file():
        raise HTTPException(status_code=404, detail="Halaman frontend belum tersedia.")
    return FileResponse(index_file, media_type="text/html; charset=utf-8")


@app.get(
    "/api/check/{uid}",
    dependencies=[Depends(verify_api_key)],
)
def check_uid(
    uid: str,
    lang: str = Query(default="en", description="Bahasa data Mihomo: en atau id"),
    refresh: bool = Query(
        default=False,
        description=f"Abaikan cache segar (tetap kena cooldown {REFRESH_COOLDOWN_SECONDS} detik)",
    ),
    char: str | None = Query(
        default=None,
        description="Opsional: filter karakter berdasarkan potongan nama (case-insensitive)",
    ),
):
    started = time.monotonic()
    try:
        clean_uid = validate_uid(uid)
        clean_lang = validate_lang(lang)
    except InvalidInputError as exc:
        return error_response(400, "invalid_input", str(exc))

    check_local_rate_limit()

    try:
        with key_lock(f"{clean_uid}_{clean_lang}"):
            raw, meta = fetch_profile(clean_uid, lang=clean_lang, refresh=refresh)
    except UpstreamBadRequestError as exc:
        return error_response(400, "upstream_bad_request", str(exc))
    except PlayerNotFoundError as exc:
        return error_response(404, "player_not_found", str(exc))
    except UpstreamRateLimitError as exc:
        return error_response(429, "upstream_rate_limit", str(exc), retry_after=exc.retry_after)
    except UpstreamUnavailableError as exc:
        return error_response(503, "upstream_unavailable", str(exc))
    except InvalidPayloadError as exc:
        return error_response(502, "invalid_payload", str(exc))
    except UpstreamError as exc:
        if exc.status_code == 424:
            return error_response(
                503,
                "upstream_unavailable",
                "Dependensi upstream Mihomo gagal (HTTP 424). Coba lagi nanti.",
            )
        return error_response(502, "upstream_error", str(exc))
    except CheckerError as exc:
        return error_response(500, "checker_error", str(exc))

    try:
        output = build_output(raw, meta, clean_lang)
    except Exception:
        logger.exception("build_output gagal untuk lang=%s", clean_lang)
        return error_response(500, "checker_error", "Data upstream tidak bisa diproses.")
    if char and char.strip():
        filtered = filter_characters(output, char)
        if not filtered:
            available = ", ".join(c["name"] for c in output["characters"]) or "kosong"
            return error_response(
                404,
                "character_not_found",
                f"Karakter '{char.strip()}' tidak ada di showcase. Yang tersedia: {available}.",
            )
        output = {**output, "characters": filtered}

    duration_ms = int((time.monotonic() - started) * 1000)
    logger.info(
        "GET /api/check lang=%s refresh=%s source=%s stale=%s duration_ms=%d",
        clean_lang,
        refresh,
        meta.get("source"),
        meta.get("stale"),
        duration_ms,
    )
    return JSONResponse(content=output, headers={"Cache-Control": "no-store"})


if STATIC_DIR.is_dir():
    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
else:

    @app.get("/static/{file_path:path}", include_in_schema=False)
    async def static_missing(file_path: str):
        return error_response(404, "not_found", "File static tidak ditemukan.")

