// Trailblazer Dossier: Cloudflare Worker (go-live).
// Port 1:1 build_output + format angka dari checker.py, plus lapisan
// publik: Cache API, rate limit, circuit breaker, header keamanan.
// Nol dependensi runtime.
//
// CATATAN BATAS PLATFORM: rate limit, circuit breaker, dan single-flight
// di bawah hidup di memori isolate, jadi TIDAK global. Banyak PoP dan
// isolate berarti batasnya perkiraan. Penegakan keras anti-enumerasi
// harus di WAF edge. Cache API juga per PoP: stale dan negative cache
// hanya berlaku di PoP yang sama.

const API_BASE = "https://api.mihomo.me/sr_info_parsed";
const ASSET_BASE = "https://raw.githubusercontent.com/Mar-7th/StarRailRes/master";
const USER_AGENT = "TrailblazerDossier/1.0 (public web; Mihomo community API client)";

const CACHE_FRESH_SECONDS = 300;
const REFRESH_COOLDOWN_SECONDS = 120; // publik lebih ketat dari lokal (60)
const STALE_MAX_SECONDS = 24 * 60 * 60;
const NEGATIVE_CACHE_SECONDS = 120;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 15000;
const ALLOWED_LANGS = ["en", "id"];

const RATE_GENERAL = { max: 12, windowMs: 60_000 }; // per IP, semua /api/
const RATE_MISS = { max: 4, windowMs: 60_000 }; // per IP, cache-miss upstream
const RATE_REFRESH = { max: 2, windowMs: 60_000 }; // per IP, refresh=true
const RATE_GLOBAL_UPSTREAM = { max: 25, windowMs: 60_000 }; // per isolate
const CIRCUIT_FAILURES = 5;
const CIRCUIT_WINDOW_MS = 60_000;
const CIRCUIT_OPEN_MS = 30_000;
const CIRCUIT_MAX_OPEN_MS = 120_000;

const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; " +
  "img-src 'self' https://raw.githubusercontent.com; connect-src 'self' https://raw.githubusercontent.com; " +
  "font-src 'none'; base-uri 'none'; form-action 'self'; " +
  "frame-ancestors 'none'; object-src 'none'; upgrade-insecure-requests";

const STAT_LABELS_EN = {
  hp: "HP",
  atk: "ATK",
  def: "DEF",
  spd: "SPD",
  crit_rate: "CRIT Rate",
  crit_dmg: "CRIT DMG",
  break_dmg: "Break Effect",
  heal_rate: "Outgoing Healing Boost",
  sp_rate: "Energy Regeneration Rate",
  effect_hit: "Effect Hit Rate",
  effect_res: "Effect RES",
  physical_dmg: "Physical DMG Boost",
  fire_dmg: "Fire DMG Boost",
  ice_dmg: "Ice DMG Boost",
  thunder_dmg: "Lightning DMG Boost",
  wind_dmg: "Wind DMG Boost",
  quantum_dmg: "Quantum DMG Boost",
  imaginary_dmg: "Imaginary DMG Boost",
  elation_dmg: "Elation DMG",
};

const RELIC_SLOTS = {
  en: { 1: "Head", 2: "Hands", 3: "Body", 4: "Feet", 5: "Planar Sphere", 6: "Link Rope" },
  id: { 1: "Kepala", 2: "Tangan", 3: "Badan", 4: "Kaki", 5: "Bola Planar", 6: "Tali Penghubung" },
};

// ---------------------------------------------------------------- helpers

function asDict(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function asList(value) {
  return Array.isArray(value) ? value : [];
}
function asFiniteFloat(value) {
  if (typeof value === "boolean" || value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function asInt(value, fallback = 0) {
  const n = asFiniteFloat(value);
  return n === null ? fallback : Math.trunc(n);
}
function asStr(value) {
  return value === null || value === undefined ? "" : String(value);
}

// Python round(): ties-to-even. JS Math.round beda di .5 persis.
function pyRound(value) {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}
function thousands(intValue) {
  const sign = intValue < 0 ? "-" : "";
  return sign + String(Math.abs(intValue)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function resolveStatLabel(field, rawName, lang) {
  if (lang === "en") return STAT_LABELS_EN[field] || rawName || field;
  let label = (rawName || "").trim();
  for (const prefix of ["Base ", "Dasar "]) {
    if (label.startsWith(prefix)) label = label.slice(prefix.length);
  }
  if (label.endsWith(" Dasar")) label = label.slice(0, -" Dasar".length);
  return label || STAT_LABELS_EN[field] || field;
}

export function formatPercent(value) {
  return `${(value * 100).toFixed(2)}%`;
}

export function formatStatValue(field, value, percent) {
  if (!Number.isFinite(value)) return "?";
  if (percent) {
    // Mihomo mengirim sp_rate sebagai bonus di atas base 100% in-game.
    // Terverifikasi 26 Desember 2026: mentah 0.2444 = total 124.44%.
    if (field === "sp_rate") value = 1.0 + value;
    return formatPercent(value);
  }
  if (field === "spd") return value.toFixed(3);
  if (field === "hp" || field === "atk" || field === "def") return thousands(pyRound(value));
  const text = value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return text || "0";
}

export function formatAffixValue(field, value, percent, isMain = false) {
  // Dari value, bukan display Mihomo yang memotong desimal.
  // Flat HP/ATK/DEF di-floor: 705.6 tampil 705, identik in-game.
  if (!Number.isFinite(value)) return "?";
  if (percent) return formatPercent(value);
  if (field === "spd") return isMain ? value.toFixed(3) : value.toFixed(2);
  if (field === "hp" || field === "atk" || field === "def") return thousands(Math.floor(value));
  const text = value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return text || "0";
}

export function iconUrl(icon) {
  if (typeof icon !== "string" || !icon.trim()) return null;
  const clean = icon.trim();
  if (clean.startsWith("http://") || clean.startsWith("https://")) return clean;
  return `${ASSET_BASE}/${clean.replace(/^\/+/, "")}`;
}

function affixObj(affixRaw, lang, isMain = false) {
  const affix = asDict(affixRaw);
  if (Object.keys(affix).length === 0) return null;
  const field = asStr(affix.field);
  const value = asFiniteFloat(affix.value);
  const percent = Boolean(affix.percent);
  return {
    field,
    name: resolveStatLabel(field, asStr(affix.name), lang),
    value,
    percent,
    display: value !== null ? formatAffixValue(field, value, percent, isMain) : "?",
    icon_url: iconUrl(affix.icon),
    count: asInt(affix.count),
    step: asInt(affix.step),
  };
}

export function getCharacterStats(characterRaw, lang = "en") {
  const character = asDict(characterRaw);
  const usable = asList(character.statistics).filter(
    (item) =>
      item !== null && typeof item === "object" && !Array.isArray(item) &&
      item.field && asFiniteFloat(item.value) !== null
  );
  let sourceItems;
  if (usable.length > 0) {
    sourceItems = usable.map((item) => [item, asFiniteFloat(item.value)]);
  } else {
    const merged = new Map();
    for (const group of ["attributes", "additions"]) {
      for (const item of asList(character[group])) {
        if (!item || typeof item !== "object" || Array.isArray(item) || !item.field) continue;
        const value = asFiniteFloat(item.value);
        if (value === null) continue;
        const key = `${item.field}|${Boolean(item.percent)}`;
        if (merged.has(key)) merged.get(key).value += value;
        else {
          merged.set(key, {
            field: String(item.field),
            name: item.name || String(item.field),
            value,
            percent: Boolean(item.percent),
          });
        }
      }
    }
    sourceItems = [...merged.values()].map((item) => [item, item.value]);
  }

  const partMap = (group) => {
    const parts = new Map();
    for (const item of asList(character[group])) {
      if (!item || typeof item !== "object" || Array.isArray(item) || !item.field) continue;
      const v = asFiniteFloat(item.value);
      if (v === null) continue;
      const key = `${item.field}|${Boolean(item.percent)}`;
      parts.set(key, (parts.get(key) || 0) + v);
    }
    return parts;
  };
  const baseParts = partMap("attributes");
  const bonusParts = partMap("additions");

  const stats = sourceItems.map(([item, value]) => {
    const field = String(item.field);
    const percent = Boolean(item.percent);
    const key = `${field}|${percent}`;
    return {
      field,
      name: resolveStatLabel(field, asStr(item.name), lang),
      value,
      percent,
      display: formatStatValue(field, value, percent),
      icon_url: iconUrl(item.icon),
      base_display: formatStatValue(field, baseParts.get(key) || 0, percent),
      bonus_display: formatStatValue(field, bonusParts.get(key) || 0, percent),
    };
  });
  if (!stats.some((s) => s.field === "sp_rate")) {
    stats.push({
      field: "sp_rate",
      name: resolveStatLabel("sp_rate", "", lang),
      value: 0,
      percent: true,
      display: formatStatValue("sp_rate", 0, true),
      icon_url: iconUrl("icon/property/IconEnergyRecovery.png"),
      base_display: "100.00%",
      bonus_display: "0.00%",
    });
  }
  return stats;
}

export function buildOutput(data, meta, lang) {
  const playerRaw = asDict(data && data.player);
  const avatarRaw = playerRaw.avatar;
  const avatarIcon =
    avatarRaw !== null && typeof avatarRaw === "object" && !Array.isArray(avatarRaw)
      ? avatarRaw.icon ?? null
      : null;
  const player = {
    uid: asStr(playerRaw.uid),
    nickname: asStr(playerRaw.nickname),
    level: asInt(playerRaw.level),
    world_level: asInt(playerRaw.world_level),
    signature: asStr(playerRaw.signature),
    is_display: Boolean(playerRaw.is_display),
    avatar_icon: avatarIcon,
    avatar_icon_url: iconUrl(avatarIcon),
  };

  const characters = [];
  for (const charRaw of asList(data && data.characters)) {
    const char = asDict(charRaw);
    if (Object.keys(char).length === 0) continue;
    const pathRaw = char.path;
    const elementRaw = char.element;
    const path = asDict(pathRaw);
    const element = asDict(elementRaw);

    let lightCone = null;
    const lc = asDict(char.light_cone);
    if (Object.keys(lc).length > 0) {
      lightCone = {
        id: lc.id ?? null,
        name: asStr(lc.name),
        rarity: asInt(lc.rarity),
        rank: asInt(lc.rank, 1),
        level: asInt(lc.level),
        promotion: asInt(lc.promotion),
        icon: lc.icon ?? null,
        icon_url: iconUrl(lc.icon),
        attributes: asList(lc.attributes)
          .filter((i) => i !== null && typeof i === "object" && !Array.isArray(i))
          .map((item) => ({
            field: asStr(item.field),
            name: resolveStatLabel(asStr(item.field), asStr(item.name), lang),
            display: formatStatValue(
              asStr(item.field),
              asFiniteFloat(item.value) || 0,
              Boolean(item.percent)
            ),
            icon_url: iconUrl(item.icon),
          })),
        properties: asList(lc.properties)
          .filter((i) => i !== null && typeof i === "object" && !Array.isArray(i))
          .map((item) => ({
            field: asStr(item.field),
            name: resolveStatLabel(asStr(item.field), asStr(item.name), lang),
            display: formatAffixValue(
              asStr(item.field),
              asFiniteFloat(item.value),
              Boolean(item.percent)
            ),
            icon_url: iconUrl(item.icon),
          })),
      };
    }

    const relics = [];
    for (const relicRaw of asList(char.relics)) {
      const relic = asDict(relicRaw);
      if (Object.keys(relic).length === 0) continue;
      const slot = asInt(relic.type);
      const slots = RELIC_SLOTS[lang] || RELIC_SLOTS.en;
      relics.push({
        id: relic.id ?? null,
        name: asStr(relic.name),
        set_id: relic.set_id ?? null,
        set_name: asStr(relic.set_name),
        rarity: asInt(relic.rarity),
        level: asInt(relic.level),
        slot,
        slot_name: slots[slot] || `Slot ${slot}`,
        icon: relic.icon ?? null,
        icon_url: iconUrl(relic.icon),
        main_affix: affixObj(relic.main_affix, lang, true),
        sub_affix: asList(relic.sub_affix)
          .map((sub) => affixObj(sub, lang))
          .filter((obj) => obj !== null),
      });
    }
    relics.sort((a, b) => a.slot - b.slot);

    const relicSets = asList(char.relic_sets)
      .map((raw) => asDict(raw))
      .filter((s) => Object.keys(s).length > 0)
      .map((s) => ({
        id: s.id ?? null,
        name: asStr(s.name),
        num: asInt(s.num),
        desc: asStr(s.desc),
        icon_url: iconUrl(s.icon),
      }));

    const skills = asList(char.skills)
      .map((raw) => asDict(raw))
      .filter((s) => Object.keys(s).length > 0)
      .map((s) => ({
        id: s.id ?? null,
        name: asStr(s.name),
        level: asInt(s.level),
        max_level: asInt(s.max_level),
        type_text: asStr(s.type_text),
        icon_url: iconUrl(s.icon),
        desc: asStr(s.simple_desc),
      }));

    const skillTrees = asList(char.skill_trees)
      .map((raw) => asDict(raw))
      .filter((n) => Object.keys(n).length > 0)
      .map((n) => ({
        id: n.id ?? null,
        level: asInt(n.level),
        max_level: asInt(n.max_level),
        anchor: asStr(n.anchor),
        parent: n.parent ?? null,
        icon_url: iconUrl(n.icon),
      }));

    characters.push({
      id: char.id ?? null,
      name: asStr(char.name),
      rarity: asInt(char.rarity),
      rank: asInt(char.rank),
      rank_icon_urls: asList(char.rank_icons).map((icon) => iconUrl(icon)),
      level: asInt(char.level),
      promotion: asInt(char.promotion),
      path: asStr(path.name || (typeof pathRaw === "string" ? pathRaw : "")),
      element: asStr(element.name || (typeof elementRaw === "string" ? elementRaw : "")),
      element_icon: element.icon ?? null,
      element_icon_url: iconUrl(element.icon),
      path_icon: path.icon ?? null,
      path_icon_url: iconUrl(path.icon),
      icon: char.icon ?? null,
      icon_url: iconUrl(char.icon),
      preview: char.preview ?? null,
      preview_url: iconUrl(char.preview),
      portrait: char.portrait ?? null,
      portrait_url: iconUrl(char.portrait),
      light_cone: lightCone,
      stats: getCharacterStats(char, lang),
      relics,
      relic_sets: relicSets,
      skills,
      skill_trees: skillTrees,
    });
  }

  return { player, characters, meta: { ...meta, lang } };
}

export function filterCharacters(output, query) {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...output.characters];
  return output.characters.filter((c) => c.name.toLowerCase().includes(needle));
}

export function isValidProfilePayload(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const player = data.player;
  if (!player || typeof player !== "object" || Array.isArray(player) || !player.uid) return false;
  return Array.isArray(data.characters);
}

// ---------------------------------------------------------------- errors

class ApiError extends Error {
  constructor(status, code, message, retryAfter = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}
// Kegagalan yang boleh jatuh ke stale cache (bukan 400/404).
function isStaleEligible(err) {
  return err instanceof ApiError && [429, 502, 503].includes(err.status);
}

// ------------------------------------------------- state per isolate
// Bukan global: lihat catatan di kepala file. Penegakan keras di WAF.

const rateBuckets = new Map(); // key -> number[] timestamps ms
const inflight = new Map(); // uid|lang -> Promise
const circuit = { failures: [], openUntil: 0, probeInFlight: false };

export function _resetState() {
  rateBuckets.clear();
  inflight.clear();
  circuit.failures = [];
  circuit.openUntil = 0;
  circuit.probeInFlight = false;
}

function rateCheck(key, limit, now) {
  const cutoff = now - limit.windowMs;
  let hits = (rateBuckets.get(key) || []).filter((t) => t > cutoff);
  if (hits.length >= limit.max) {
    rateBuckets.set(key, hits);
    return Math.max(1, Math.ceil((limit.windowMs - (now - hits[0])) / 1000));
  }
  hits.push(now);
  rateBuckets.set(key, hits);
  if (rateBuckets.size > 10000) rateBuckets.clear(); // jaga memori isolate
  return null;
}

function circuitRecordFailure(now, retryAfterSeconds, forceOpen = false) {
  circuit.failures = circuit.failures.filter((t) => t > now - CIRCUIT_WINDOW_MS);
  circuit.failures.push(now);
  if (forceOpen || circuit.failures.length >= CIRCUIT_FAILURES) {
    const openMs = retryAfterSeconds
      ? Math.min(retryAfterSeconds * 1000, CIRCUIT_MAX_OPEN_MS)
      : CIRCUIT_OPEN_MS;
    circuit.openUntil = now + Math.max(openMs, CIRCUIT_OPEN_MS);
    circuit.failures = [];
  }
}
function circuitRecordSuccess() {
  circuit.failures = [];
  circuit.openUntil = 0;
  circuit.probeInFlight = false;
}

// ---------------------------------------------------------------- http

function securityHeaders(pathname) {
  const headers = {
    "Content-Security-Policy": CSP,
    // Bertahap: naikkan ke 31536000 includeSubDomains setelah stabil 7 hari.
    "Strict-Transport-Security": "max-age=300",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
  };
  if (pathname.startsWith("/api/") || /^\/uid\//i.test(pathname)) {
    headers["X-Robots-Tag"] = "noindex, nofollow";
  }
  return headers;
}

function jsonResponse(body, status, pathname, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...securityHeaders(pathname),
      ...extra,
    },
  });
}

function errorResponse(err, pathname) {
  const extra = {};
  if (err.retryAfter !== null && err.retryAfter !== undefined) {
    extra["Retry-After"] = String(err.retryAfter);
  }
  return jsonResponse(
    { error: { code: err.code, message: err.message, status: err.status, retry_after: err.retryAfter ?? null } },
    err.status,
    pathname,
    extra
  );
}

async function readBodyCapped(response) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (text.length > MAX_RESPONSE_BYTES) {
      throw new ApiError(502, "invalid_payload", "Respons Mihomo melebihi batas ukuran yang wajar, dibatalkan.");
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new ApiError(502, "invalid_payload", "Respons Mihomo melebihi batas ukuran yang wajar, dibatalkan.");
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function fetchUpstream(uid, lang, fetchFn) {
  let response;
  try {
    response = await fetchFn(`${API_BASE}/${uid}?lang=${lang}`, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    throw new ApiError(503, "upstream_unavailable", "Tidak bisa terhubung ke Mihomo. Coba lagi nanti.");
  }
  const status = response.status;
  if (status === 400) {
    throw new ApiError(400, "upstream_bad_request", "Mihomo menolak request (400). UID atau bahasa tidak valid.");
  }
  if (status === 404) {
    throw new ApiError(404, "player_not_found", "UID tidak ditemukan di Mihomo (404). Cek lagi UID-nya, atau profil belum pernah terindeks.");
  }
  if (status === 429) {
    const raw = response.headers.get("Retry-After");
    const retryAfter = raw && /^\d+$/.test(raw.trim()) ? parseInt(raw.trim(), 10) : null;
    throw new ApiError(
      429,
      "upstream_rate_limit",
      retryAfter ? `Kena rate limit Mihomo (429). Coba lagi dalam ${retryAfter} detik.` : "Kena rate limit Mihomo (429). Tunggu sebentar lalu coba lagi.",
      retryAfter
    );
  }
  if (status === 424 || status >= 500) {
    // 424: dependensi upstream gagal, bukan bukti maintenance.
    // Label tetap upstream_unavailable, jangan game_maintenance.
    throw new ApiError(503, "upstream_unavailable", `Mihomo lagi bermasalah (HTTP ${status}). Coba lagi nanti.`);
  }
  if (status !== 200) {
    throw new ApiError(502, "upstream_error", `Mihomo mengembalikan HTTP ${status}.`);
  }
  const text = await readBodyCapped(response);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ApiError(502, "invalid_payload", "Respons Mihomo bukan JSON yang valid.");
  }
  if (!isValidProfilePayload(data)) {
    throw new ApiError(502, "invalid_payload", "Struktur data Mihomo tidak seperti yang diharapkan (player.uid atau characters hilang).");
  }
  return data;
}

// ---------------------------------------------------------------- cache

function cacheKey(uid, lang) {
  return new Request(`https://cache.internal/${uid}/${lang}`);
}

async function readCache(cache, uid, lang) {
  try {
    const hit = await cache.match(cacheKey(uid, lang));
    if (!hit) return null;
    const cachedAt = Number(hit.headers.get("X-Cached-At"));
    const body = await hit.json();
    if (!Number.isFinite(cachedAt) || !body || typeof body !== "object") return null;
    return { body, cachedAt };
  } catch {
    return null; // cache rusak dianggap tidak ada
  }
}

async function writeCache(cache, uid, lang, body, cachedAt, ctx) {
  const stored = new Response(JSON.stringify(body), {
    headers: {
      "Content-Type": "application/json",
      "X-Cached-At": String(cachedAt),
      // Cache API menghormati max-age; stale 24 jam butuh entri hidup selama itu.
      "Cache-Control": `public, max-age=${STALE_MAX_SECONDS}`,
    },
  });
  const put = cache.put(cacheKey(uid, lang), stored);
  if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(put.catch(() => {}));
  else await put.catch(() => {});
}

function serveOutput(output, meta, charQuery, pathname) {
  let result = { ...output, meta: { ...meta, lang: output.meta.lang } };
  if (charQuery && charQuery.trim()) {
    const filtered = filterCharacters(result, charQuery);
    if (filtered.length === 0) {
      const available = result.characters.map((c) => c.name).join(", ") || "kosong";
      throw new ApiError(
        404,
        "character_not_found",
        `Karakter '${charQuery.trim()}' tidak ada di showcase. Yang tersedia: ${available}.`
      );
    }
    result = { ...result, characters: filtered };
  }
  return jsonResponse(result, 200, pathname);
}

// ---------------------------------------------------------------- api

async function handleCheck(request, url, env, ctx, deps) {
  const pathname = url.pathname;
  const now = deps.now();

  // Anti cross-site: API ini hanya buat halaman sendiri.
  const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    throw new ApiError(403, "request_blocked", "Request cross-site ke API ditolak.");
  }
  const origin = request.headers.get("Origin");
  if (origin !== null) {
    let originHost = null;
    try {
      originHost = new URL(origin).host;
    } catch {
      originHost = null;
    }
    if (!originHost || originHost.toLowerCase() !== url.host.toLowerCase()) {
      throw new ApiError(403, "request_blocked", "Origin tidak cocok dengan host.");
    }
  }

  const uid = pathname.slice("/api/check/".length);
  if (!/^[0-9]{9}$/.test(uid)) {
    throw new ApiError(400, "invalid_input", "UID HSR harus tepat 9 digit angka ASCII, contoh 800000000.");
  }
  const lang = (url.searchParams.get("lang") || "en").trim().toLowerCase();
  if (!ALLOWED_LANGS.includes(lang)) {
    throw new ApiError(400, "invalid_input", `Bahasa '${lang}' tidak didukung. Pilihan: en, id.`);
  }
  const refreshRaw = (url.searchParams.get("refresh") || "false").trim().toLowerCase();
  if (!["true", "false", "1", "0"].includes(refreshRaw)) {
    throw new ApiError(400, "invalid_input", "Parameter refresh harus true atau false.");
  }
  const refresh = refreshRaw === "true" || refreshRaw === "1";
  const charQuery = url.searchParams.get("char");
  if (charQuery !== null && charQuery.length > 64) {
    throw new ApiError(400, "invalid_input", "Parameter char maksimal 64 karakter.");
  }

  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const generalRetry = rateCheck(`api|${ip}`, RATE_GENERAL, now);
  if (generalRetry !== null) {
    throw new ApiError(429, "rate_limited", `Terlalu banyak request. Coba lagi dalam ${generalRetry} detik.`, generalRetry);
  }
  if (refresh) {
    const refreshRetry = rateCheck(`refresh|${ip}`, RATE_REFRESH, now);
    if (refreshRetry !== null) {
      throw new ApiError(429, "rate_limited", `Terlalu banyak refresh. Coba lagi dalam ${refreshRetry} detik.`, refreshRetry);
    }
  }

  const cache = deps.caches.default;
  const cached = await readCache(cache, uid, lang);
  const ageSeconds = cached ? Math.max(0, (now - cached.cachedAt) / 1000) : null;

  if (cached && cached.body.negative) {
    if (ageSeconds < NEGATIVE_CACHE_SECONDS) {
      throw new ApiError(404, "player_not_found", "UID tidak ditemukan di Mihomo (404). Cek lagi UID-nya, atau profil belum pernah terindeks.");
    }
  } else if (cached) {
    if (!refresh && ageSeconds < CACHE_FRESH_SECONDS) {
      return serveOutput(cached.body.output, {
        source: "cache", cache_age_seconds: Math.round(ageSeconds),
        cooldown_active: false, stale: false,
      }, charQuery, pathname);
    }
    if (refresh && ageSeconds < REFRESH_COOLDOWN_SECONDS) {
      return serveOutput(cached.body.output, {
        source: "cache", cache_age_seconds: Math.round(ageSeconds),
        cooldown_active: true, stale: false,
      }, charQuery, pathname);
    }
  }

  const staleOrThrow = (err) => {
    if (cached && !cached.body.negative && ageSeconds <= STALE_MAX_SECONDS && isStaleEligible(err)) {
      return serveOutput(cached.body.output, {
        source: "stale", cache_age_seconds: Math.round(ageSeconds),
        cooldown_active: false, stale: true, stale_reason: err.message,
      }, charQuery, pathname);
    }
    throw err;
  };

  // Circuit breaker: saat open, layani stale atau tolak tanpa upstream.
  const isProbe = circuit.openUntil > 0 && now >= circuit.openUntil && !circuit.probeInFlight;
  if (circuit.openUntil > now || (circuit.openUntil > 0 && now >= circuit.openUntil && circuit.probeInFlight)) {
    const retry = Math.max(1, Math.ceil((circuit.openUntil - now) / 1000));
    return staleOrThrow(new ApiError(503, "upstream_unavailable", "Mihomo lagi bermasalah. Coba lagi nanti.", retry));
  }

  const flightKey = `${uid}|${lang}`;
  let flight = inflight.get(flightKey);
  if (!flight) {
    // Hanya pemimpin flight yang kena hitungan miss + global.
    const missRetry = rateCheck(`miss|${ip}`, RATE_MISS, now);
    if (missRetry !== null) {
      return staleOrThrow(new ApiError(429, "rate_limited", `Terlalu banyak cek UID baru. Coba lagi dalam ${missRetry} detik.`, missRetry));
    }
    const globalRetry = rateCheck("global-upstream", RATE_GLOBAL_UPSTREAM, now);
    if (globalRetry !== null) {
      return staleOrThrow(new ApiError(429, "rate_limited", `Server lagi sibuk. Coba lagi dalam ${globalRetry} detik.`, globalRetry));
    }
    if (isProbe) circuit.probeInFlight = true;
    flight = (async () => {
      try {
        const raw = await fetchUpstream(uid, lang, deps.fetch);
        const output = buildOutput(raw, {}, lang);
        const cachedAt = deps.now();
        await writeCache(cache, uid, lang, { output }, cachedAt, ctx);
        circuitRecordSuccess();
        return { output, cachedAt };
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          await writeCache(cache, uid, lang, { negative: true }, deps.now(), ctx);
        } else if (isStaleEligible(err)) {
          circuitRecordFailure(deps.now(), err.retryAfter, isProbe);
        }
        if (isProbe) circuit.probeInFlight = false;
        throw err;
      } finally {
        inflight.delete(flightKey);
      }
    })();
    inflight.set(flightKey, flight);
  }

  try {
    const { output } = await flight;
    return serveOutput(output, {
      source: "upstream", cache_age_seconds: 0, cooldown_active: false, stale: false,
    }, charQuery, pathname);
  } catch (err) {
    return staleOrThrow(err);
  }
}

// ---------------------------------------------------------------- routes

async function serveAsset(request, url, env, assetPath) {
  if (!env || !env.ASSETS || typeof env.ASSETS.fetch !== "function") {
    throw new ApiError(404, "not_found", "Halaman frontend belum tersedia.");
  }
  const assetUrl = new URL(url);
  assetUrl.pathname = assetPath;
  assetUrl.search = "";
  const assetResponse = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method }));
  const headers = new Headers(assetResponse.headers);
  const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".jpg": "image/jpeg", ".png": "image/png" };
  const ext = assetPath.slice(assetPath.lastIndexOf("."));
  if (types[ext]) headers.set("Content-Type", types[ext]);
  for (const [k, v] of Object.entries(securityHeaders(url.pathname))) headers.set(k, v);
  if (assetPath === "/" || assetPath === "/index.html") headers.set("Cache-Control", "no-cache");
  return new Response(request.method === "HEAD" ? null : assetResponse.body, {
    status: assetResponse.status,
    headers,
  });
}

export async function handleRequest(request, env, ctx, deps = {}) {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const resolvedDeps = {
    fetch: deps.fetch || ((...args) => fetch(...args)),
    caches: deps.caches || caches,
    now: deps.now || (() => Date.now()),
  };
  try {
    if (request.method !== "GET" && request.method !== "HEAD") {
      throw new ApiError(405, "method_not_allowed", "Method tidak didukung.");
    }
    if (pathname === "/about") {
      return serveAsset(request, url, env, "/about.html");
    }
    if (pathname === "/health") {
      return jsonResponse({ status: "ok" }, 200, pathname);
    }
    if (pathname === "/robots.txt") {
      return new Response("User-agent: *\nDisallow: /api/\nDisallow: /uid/\n", {
        headers: { "Content-Type": "text/plain; charset=utf-8", ...securityHeaders(pathname) },
      });
    }
    if (pathname === "/docs" || pathname === "/redoc" || pathname === "/openapi.json") {
      throw new ApiError(404, "not_found", "Tidak ditemukan.");
    }
    if (pathname === "/" || /^\/(uid|UID)\/[0-9]{9}\/?$/.test(pathname)) {
      return await serveAsset(request, url, env, "/index.html");
    }
    if (pathname.startsWith("/static/")) {
      // index.html mereferensi /static/*, assets directory adalah static/ itu sendiri.
      const rest = pathname.slice("/static/".length);
      if (!rest || rest.includes("..")) throw new ApiError(404, "not_found", "Tidak ditemukan.");
      return await serveAsset(request, url, env, `/${rest}`);
    }
    if (pathname.startsWith("/api/check/")) {
      return await handleCheck(request, url, env, ctx, resolvedDeps);
    }
    throw new ApiError(404, "not_found", "Tidak ditemukan.");
  } catch (err) {
    if (err instanceof ApiError) return errorResponse(err, pathname);
    // Fallback tanpa traceback, tanpa detail internal.
    return errorResponse(new ApiError(500, "checker_error", "Terjadi kesalahan tak terduga."), pathname);
  }
}

export default {
  fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },
};
