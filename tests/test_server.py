"""Tes server Tahap 2: offline, upstream di-mock."""

import copy
import os
import subprocess
import sys
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient

import checker
import server

PAYLOAD = {
    "player": {
        "uid": "800000000", "nickname": "Contoh", "level": 70, "world_level": 6,
        "signature": "</>", "is_display": True,
        "avatar": {"id": "1401", "name": "The Herta", "icon": "icon/avatar/1401.png"},
    },
    "characters": [{
        "id": "1401", "name": "The Herta", "rarity": 5, "rank": 0, "level": 80,
        "promotion": 6, "path": {"name": "Erudition"}, "element": {"name": "Ice"},
        "icon": "icon/character/1401.png", "light_cone": None,
        "statistics": [{"field": "sp_rate", "name": "Energy Regeneration Rate",
                        "value": 0.2444, "percent": True}],
        "relics": [], "relic_sets": [], "skills": [],
    }],
}
META = {"source": "cache", "cache_age_seconds": 12, "cooldown_active": False, "stale": False}


def fake_fetch(uid, lang="en", refresh=False):
    return copy.deepcopy(PAYLOAD), dict(META)


class ServerTest(unittest.TestCase):
    def setUp(self):
        server._rate_hits.clear()
        self.client = TestClient(server.app, raise_server_exceptions=False)

    def get_check(self, path="/api/check/800000000", **kwargs):
        with mock.patch.object(server, "fetch_profile", side_effect=fake_fetch):
            return self.client.get(path, **kwargs)

    def test_health_tanpa_path(self):
        r = self.client.get("/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")
        self.assertNotIn("/home", r.text)

    def test_index_dan_header_keamanan(self):
        r = self.client.get("/")
        self.assertEqual(r.status_code, 200)
        self.assertIn("text/html", r.headers["content-type"])
        self.assertIn("script-src 'self'", r.headers["content-security-policy"])
        self.assertEqual(r.headers["x-content-type-options"], "nosniff")
        self.assertEqual(r.headers["x-frame-options"], "DENY")

    def test_docs_tanpa_csp_ketat(self):
        r = self.client.get("/docs")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("content-security-policy", r.headers)

    def test_kontrak_json_satu_banding_satu(self):
        r = self.get_check()
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertEqual(data["player"]["avatar_icon"], "icon/avatar/1401.png")
        self.assertTrue(data["player"]["avatar_icon_url"].endswith("/icon/avatar/1401.png"))
        self.assertEqual(data["player"]["signature"], "</>")
        self.assertIsNone(data["characters"][0]["light_cone"])
        stat = data["characters"][0]["stats"][0]
        self.assertEqual(stat["value"], 0.2444)
        self.assertEqual(stat["display"], "124.44%")
        self.assertEqual(r.headers["cache-control"], "no-store")

    def test_filter_char(self):
        r = self.get_check("/api/check/800000000?char=herta")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(r.json()["characters"]), 1)
        r = self.get_check("/api/check/800000000?char=firefly")
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.json()["error"]["code"], "character_not_found")

    def test_validasi_input(self):
        for path in ["/api/check/12345678", "/api/check/1234567890",
                     "/api/check/８００００００００", "/api/check/800000000?lang=jp"]:
            r = self.get_check(path)
            self.assertEqual(r.status_code, 400, path)
            self.assertEqual(r.json()["error"]["code"], "invalid_input")
        r = self.get_check("/api/check/800000000?refresh=abc")
        self.assertEqual(r.status_code, 422)
        self.assertEqual(r.json()["error"]["code"], "invalid_query")

    def test_pemetaan_error(self):
        cases = [
            (checker.PlayerNotFoundError("x", 404), 404, "player_not_found", None),
            (checker.UpstreamBadRequestError("x", 400), 400, "upstream_bad_request", None),
            (checker.UpstreamRateLimitError("x", retry_after=17), 429, "upstream_rate_limit", "17"),
            (checker.UpstreamUnavailableError("x", 503), 503, "upstream_unavailable", None),
            (checker.UpstreamError("x", 424), 503, "upstream_unavailable", None),
            (checker.InvalidPayloadError("x"), 502, "invalid_payload", None),
            (checker.UpstreamError("x", 418), 502, "upstream_error", None),
        ]
        for exc, status, code, retry in cases:
            server._rate_hits.clear()
            with mock.patch.object(server, "fetch_profile", side_effect=exc):
                r = self.client.get("/api/check/800000000")
            self.assertEqual(r.status_code, status, code)
            self.assertEqual(r.json()["error"]["code"], code)
            self.assertEqual(r.headers.get("retry-after"), retry)

    def test_proteksi_lokal(self):
        r = self.get_check(headers={"Host": "evil.com"})
        self.assertEqual(r.status_code, 403)
        self.assertIn("content-security-policy", r.headers)
        self.assertEqual(r.headers["x-content-type-options"], "nosniff")
        for headers in [{"Sec-Fetch-Site": "cross-site"},
                        {"Origin": "http://evil.example"},
                        {"Origin": "null"}]:
            r = self.get_check(headers=headers)
            self.assertEqual(r.status_code, 403, headers)
        r = self.get_check(headers={"Origin": "http://testserver"})
        self.assertEqual(r.status_code, 200)

    def test_route_dan_static_404(self):
        for path in ["/api/ngasal", "/static/tidak-ada.css"]:
            r = self.client.get(path)
            self.assertEqual(r.status_code, 404, path)
            self.assertEqual(r.json()["error"]["code"], "not_found")

    def test_rate_limit_lokal(self):
        old = server.RATE_LIMIT_MAX
        server.RATE_LIMIT_MAX = 3
        try:
            codes = [self.get_check().status_code for _ in range(5)]
        finally:
            server.RATE_LIMIT_MAX = old
        self.assertEqual(codes, [200, 200, 200, 429, 429])

    def test_lock_stampede_serial(self):
        active = 0
        peak = 0
        guard = threading.Lock()

        def slow(uid, lang="en", refresh=False):
            nonlocal active, peak
            with guard:
                active += 1
                peak = max(peak, active)
            time.sleep(0.05)
            with guard:
                active -= 1
            return copy.deepcopy(PAYLOAD), dict(META)

        with mock.patch.object(server, "fetch_profile", side_effect=slow):
            threads = [threading.Thread(
                target=lambda: self.client.get("/api/check/800000000")) for _ in range(4)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()
        self.assertEqual(peak, 1)
        self.assertEqual(len(server._inflight_locks), 0)


class EnvTest(unittest.TestCase):
    def run_env(self, env, code="import server; print('IMPORT_OK')"):
        root = Path(__file__).resolve().parent.parent
        return subprocess.run(
            [sys.executable, "-c", code], capture_output=True, text=True,
            cwd=root, env={**os.environ, **env}, timeout=60,
        )

    def test_fail_fast(self):
        for env in [{"HSR_CHECKER_ENV": "prod"},
                    {"HSR_CHECKER_ENV": "production"},
                    {"HSR_CHECKER_RATE_LIMIT_MAX": "0"},
                    {"HSR_CHECKER_ALLOWED_HOSTS": ""}]:
            result = self.run_env(env)
            self.assertNotEqual(result.returncode, 0, env)

    def test_api_key_production(self):
        code = """
from unittest import mock
from fastapi.testclient import TestClient
import server
payload = {"player": {"uid": "800000000", "nickname": "x", "level": 1,
  "world_level": 1, "signature": "", "is_display": True,
  "avatar": {"icon": "icon/avatar/1.png"}}, "characters": []}
meta = {"source": "cache", "cache_age_seconds": 0, "cooldown_active": False, "stale": False}
with mock.patch.object(server, "fetch_profile", return_value=(payload, meta)):
    c = TestClient(server.app, raise_server_exceptions=False)
    print(c.get("/api/check/800000000").status_code)
    print(c.get("/api/check/800000000", headers={"X-API-Key": "salah"}).status_code)
    print(c.get("/api/check/800000000", headers={b"X-API-Key": b"kunci-\\xc3\\xa9"}).status_code)
    print(c.get("/api/check/800000000", headers={"X-API-Key": "rahasia"}).status_code)
    print(c.get("/docs").status_code)
"""
        result = self.run_env(
            {"HSR_CHECKER_ENV": "production", "HSR_CHECKER_API_KEY": "rahasia",
             "HSR_CHECKER_ALLOWED_HOSTS": "127.0.0.1,localhost,testserver"}, code)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.split(), ["401", "401", "401", "200", "404"])


if __name__ == "__main__":
    unittest.main()
