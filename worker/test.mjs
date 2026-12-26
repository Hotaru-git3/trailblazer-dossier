import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildOutput, formatStatValue, formatAffixValue, handleRequest, _resetState,
} from "./worker.js";

const fixture = JSON.parse(readFileSync(new URL("./fixture.json", import.meta.url), "utf8"));
const UID = "800000001";

function mockCaches() {
  const store = new Map();
  return {
    store,
    default: {
      async match(req) {
        const hit = store.get(req.url);
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) { store.set(req.url, res.clone()); },
    },
  };
}
const mockAssets = {
  async fetch(req) {
    return new Response(`asset:${new URL(req.url).pathname}`, {
      headers: { "Content-Type": "text/html" },
    });
  },
};
function okFetch(counter) {
  return async () => {
    counter.count += 1;
    return new Response(JSON.stringify(fixture), {
      headers: { "Content-Type": "application/json" },
    });
  };
}
function req(path, headers = {}) {
  return new Request(`https://hsr.example${path}`, {
    headers: { "CF-Connecting-IP": "203.0.113.7", ...headers },
  });
}
let nowMs;
function deps(fetchFn, caches) {
  return { fetch: fetchFn, caches, now: () => nowMs };
}

beforeEach(() => { _resetState(); nowMs = 1_700_000_000_000; });

test("format ERR/SPD/floor/persen/ribuan", () => {
  assert.equal(formatStatValue("sp_rate", 0.24439401, true), "124.44%");
  assert.equal(formatStatValue("sp_rate", 0, true), "100.00%");
  assert.equal(formatStatValue("spd", 129.032, false), "129.032");
  assert.equal(formatStatValue("hp", 3114.4, false), "3,114");
  assert.equal(formatStatValue("crit_rate", 0.3, true), "30.00%");
  assert.equal(formatAffixValue("hp", 705.6, false, true), "705");
  assert.equal(formatAffixValue("spd", 25.032, false, true), "25.032");
  assert.equal(formatAffixValue("spd", 6.9, false, false), "6.90");
  assert.equal(formatAffixValue("sp_rate", 0.1944, true), "19.44%");
});

test("buildOutput field lengkap + suntik ERR absen", () => {
  const out = buildOutput(fixture, { source: "upstream" }, "en");
  const c = out.characters[0];
  assert.equal(out.player.avatar_icon_url.endsWith("icon/avatar/1401.png"), true);
  assert.equal(c.preview_url.endsWith("image/character_preview/1401.png"), true);
  assert.equal(c.element_icon_url.endsWith("icon/element/Ice.png"), true);
  assert.equal(c.path_icon_url.endsWith("icon/path/Erudition.png"), true);
  assert.equal(c.rank_icon_urls.length, 6);
  assert.equal(c.skills[0].desc, "Fixture skill desc.");
  assert.equal(c.skill_trees[1].parent, 1401001);
  assert.equal(c.relic_sets[0].icon_url.endsWith("icon/relic/122.png"), true);
  assert.equal(c.relics[0].main_affix.display, "705");
  assert.equal(c.relics[0].main_affix.icon_url.endsWith("IconMaxHP.png"), true);
  assert.equal(c.relics[1].slot_name, "Feet");
  assert.equal(c.light_cone.attributes[0].display, "953");
  assert.equal(c.light_cone.properties[0].display, "12.00%");
  const hp = c.stats.find((s) => s.field === "hp");
  assert.deepEqual([hp.display, hp.base_display, hp.bonus_display], ["3,114", "1,895", "1,219"]);
  const err2 = out.characters[1].stats.find((s) => s.field === "sp_rate");
  assert.equal(err2.display, "100.00%");
  assert.equal(out.characters[1].path, "Destruction");
  assert.equal(out.meta.lang, "en");
});

test("validasi UID/lang/char + method + docs 404", async () => {
  const d = deps(okFetch({ count: 0 }), mockCaches());
  assert.equal((await handleRequest(req("/api/check/123"), {}, null, d)).status, 400);
  assert.equal((await handleRequest(req(`/api/check/${UID}?lang=fr`), {}, null, d)).status, 400);
  assert.equal((await handleRequest(req(`/api/check/${UID}?char=${"x".repeat(65)}`), {}, null, d)).status, 400);
  const post = new Request("https://hsr.example/health", { method: "POST" });
  assert.equal((await handleRequest(post, {}, null, d)).status, 405);
  assert.equal((await handleRequest(req("/docs"), {}, null, d)).status, 404);
  assert.equal((await handleRequest(req("/openapi.json"), {}, null, d)).status, 404);
});

test("cache fresh + cooldown refresh 120s", async () => {
  const counter = { count: 0 };
  const d = deps(okFetch(counter), mockCaches());
  let res = await handleRequest(req(`/api/check/${UID}`), {}, null, d);
  assert.equal((await res.json()).meta.source, "upstream");
  nowMs += 30_000;
  res = await handleRequest(req(`/api/check/${UID}`), {}, null, d);
  let body = await res.json();
  assert.equal(body.meta.source, "cache");
  assert.equal(body.meta.cache_age_seconds, 30);
  res = await handleRequest(req(`/api/check/${UID}?refresh=true`), {}, null, d);
  body = await res.json();
  assert.equal(body.meta.cooldown_active, true);
  assert.equal(counter.count, 1);
  nowMs += 100_000; // umur 130s, lewat cooldown
  res = await handleRequest(req(`/api/check/${UID}?refresh=true`), {}, null, d);
  assert.equal((await res.json()).meta.source, "upstream");
  assert.equal(counter.count, 2);
});

test("stale-if-error 503, bukan buat 404", async () => {
  const counter = { count: 0 };
  const caches = mockCaches();
  await handleRequest(req(`/api/check/${UID}`), {}, null, deps(okFetch(counter), caches));
  nowMs += 400_000; // lewat fresh
  const fail503 = async () => new Response("x", { status: 503 });
  let res = await handleRequest(req(`/api/check/${UID}`), {}, null, deps(fail503, caches));
  let body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.meta.source, "stale");
  assert.equal(body.meta.stale, true);
  const fail404 = async () => new Response("x", { status: 404 });
  res = await handleRequest(req(`/api/check/${UID}`), {}, null, deps(fail404, caches));
  assert.equal(res.status, 404);
});

test("negative cache 404 120s", async () => {
  const counter = { count: 0 };
  const fetch404 = async () => { counter.count += 1; return new Response("x", { status: 404 }); };
  const d = deps(fetch404, mockCaches());
  assert.equal((await handleRequest(req(`/api/check/${UID}`), {}, null, d)).status, 404);
  nowMs += 60_000;
  assert.equal((await handleRequest(req(`/api/check/${UID}`), {}, null, d)).status, 404);
  assert.equal(counter.count, 1);
  nowMs += 70_000; // umur 130s
  assert.equal((await handleRequest(req(`/api/check/${UID}`), {}, null, d)).status, 404);
  assert.equal(counter.count, 2);
});

test("rate limit cache-miss 4/60s per IP", async () => {
  const counter = { count: 0 };
  const d = deps(okFetch(counter), mockCaches());
  for (let i = 1; i <= 4; i++) {
    const uid = `80000000${i}`;
    assert.equal((await handleRequest(req(`/api/check/${uid}`), {}, null, d)).status, 200);
  }
  const res = await handleRequest(req("/api/check/800000009"), {}, null, d);
  assert.equal(res.status, 429);
  assert.ok(res.headers.get("Retry-After"));
});

test("header keamanan + robots + health + asset routes", async () => {
  const d = deps(okFetch({ count: 0 }), mockCaches());
  const res = await handleRequest(req(`/api/check/${UID}`), {}, null, d);
  assert.match(res.headers.get("Content-Security-Policy"), /default-src 'none'/);
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(res.headers.get("X-Frame-Options"), "DENY");
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  assert.match(res.headers.get("X-Robots-Tag"), /noindex/);
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), null);
  const health = await handleRequest(req("/health"), {}, null, d);
  assert.deepEqual(await health.json(), { status: "ok" });
  const robots = await handleRequest(req("/robots.txt"), {}, null, d);
  assert.match(await robots.text(), /Disallow: \/api\//);
  const env = { ASSETS: mockAssets };
  const home = await handleRequest(req("/"), env, null, d);
  assert.equal(await home.text(), "asset:/index.html");
  const uidPage = await handleRequest(req(`/uid/${UID}`), env, null, d);
  assert.equal(uidPage.status, 200);
  assert.match(uidPage.headers.get("X-Robots-Tag"), /noindex/);
  const js = await handleRequest(req("/static/app.js"), env, null, d);
  assert.equal(await js.text(), "asset:/app.js");
});

test("Sec-Fetch-Site cross-site + Origin asing ditolak", async () => {
  const d = deps(okFetch({ count: 0 }), mockCaches());
  const cross = await handleRequest(
    req(`/api/check/${UID}`, { "Sec-Fetch-Site": "cross-site" }), {}, null, d);
  assert.equal(cross.status, 403);
  const badOrigin = await handleRequest(
    req(`/api/check/${UID}`, { Origin: "https://evil.example" }), {}, null, d);
  assert.equal(badOrigin.status, 403);
  const goodOrigin = await handleRequest(
    req(`/api/check/${UID}`, { Origin: "https://hsr.example" }), {}, null, d);
  assert.equal(goodOrigin.status, 200);
});

test("char filter + tidak ketemu 404", async () => {
  const d = deps(okFetch({ count: 0 }), mockCaches());
  const res = await handleRequest(req(`/api/check/${UID}?char=second`), {}, null, d);
  const body = await res.json();
  assert.equal(body.characters.length, 1);
  assert.equal(body.characters[0].name, "Second Fixture");
  const miss = await handleRequest(req(`/api/check/${UID}?char=zzz`), {}, null, d);
  assert.equal(miss.status, 404);
  assert.equal((await miss.json()).error.code, "character_not_found");
});

test("424 jadi 503 upstream_unavailable", async () => {
  const d = deps(async () => new Response("x", { status: 424 }), mockCaches());
  const res = await handleRequest(req(`/api/check/${UID}`), {}, null, d);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error.code, "upstream_unavailable");
});
