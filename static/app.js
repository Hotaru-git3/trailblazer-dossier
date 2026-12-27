"use strict";

/* Trailblazer Dossier: renderer XSS-safe.
   Semua string dari API masuk DOM lewat textContent. Nol innerHTML. */

const ELEMENT_CLASS_MAP = Object.freeze({
  physical: "el-physical",
  fire: "el-fire",
  ice: "el-ice",
  lightning: "el-lightning",
  wind: "el-wind",
  quantum: "el-quantum",
  imaginary: "el-imaginary",
});

const ALLOWED_ATTRS = new Set([
  "id", "role", "type", "tabindex", "title", "alt", "width", "height",
  "loading", "decoding", "referrerpolicy", "aria-label", "aria-labelledby",
  "aria-controls", "aria-selected", "aria-describedby", "aria-busy",
  "aria-live", "aria-hidden",
]);

const form = document.getElementById("check-form");
const uidInput = document.getElementById("uid-input");
const langSelect = document.getElementById("lang-select");
const checkButton = document.getElementById("check-button");
const refreshButton = document.getElementById("refresh-button");
const uidError = document.getElementById("uid-error");
const statusRegion = document.getElementById("status-region");
const profileRegion = document.getElementById("profile-region");
const tabsRegion = document.getElementById("tabs-region");
const detailRegion = document.getElementById("detail-region");
const topbar = document.querySelector(".topbar");
const brandHome = document.getElementById("brand-home");


const TEXT = {
  id: {
    check: "Cek", language: "Bahasa", preview: "Contoh tampilan", headline: "CEK BUILD SHOWCASE LO",
    lead: "Delapan karakter showcase lo, dibedah sampai Relic dan traces-nya. Cukup UID, tanpa login.",
    note: "Pastikan Show Character Details menyala di profil in-game supaya detailnya terbaca.",
    about: "Tentang situs ini",
    loading: "Memuat data", pickChar: "Pilih karakter", inactive: " (belum aktif)",
    downloadCard: "Kartu share", download: "Download", close: "Tutup", shareHint: "Klik kanan atau pakai tombol Download buat simpan.", copyLink: "Salin link", copied: "Link tersalin", traceHint: "Ketuk ikon buat lihat nama skill atau trace.",
    noRelic: "Tidak ada Relic terpasang.", emptyTitle: "Showcase kosong",
    emptyBody: "Profil terbaca, tapi tidak ada karakter yang dipajang. Pasang karakter di Support atau Starfaring Companions in-game, lalu logout sebentar supaya sinkron.",
    passive: "Bonus pasif", noLc: "Light Cone tidak dipasang",
    hiddenTitle: "Detail karakter disembunyikan.",
    hiddenBody: "Nyalakan Show Character Details di profil in-game, lalu logout sebentar supaya sinkron.",
    staleTitle: "Upstream gagal.", staleBody: (age, reason) => `Menampilkan cache lama berumur ${age} detik.` + (reason ? ` Sebab: ${reason}` : ""),
    cooldown: "Refresh ditahan cooldown 60 detik.",
    notFound: ["UID tidak ditemukan.", "Cek lagi 9 digit UID-nya, atau pastikan profil sudah pernah terindeks."],
    rateLimit: ["Kena rate limit.", "Tunggu sebentar lalu coba lagi."],
    upstream: ["Mihomo sedang gangguan.", "Coba lagi beberapa saat lagi."],
    invalid: "Input tidak valid.", failed: (s) => `Gagal (${s}).`, unexpected: "Terjadi kesalahan tak terduga.",
    serverTitle: "Server lokal tidak terjangkau.", serverBody: "Pastikan Uvicorn masih berjalan, lalu coba lagi.",
    uidError: "UID harus tepat 9 digit angka.",
  },
  en: {
    check: "Check", language: "Language", preview: "Preview", headline: "CHECK YOUR SHOWCASE BUILD",
    lead: "Your eight showcase characters, broken down to their Relics and traces. Just a UID, no login.",
    note: "Make sure Show Character Details is on in your in-game profile so the details can be read.",
    about: "About this site",
    loading: "Loading data", pickChar: "Pick a character", inactive: " (not active yet)",
    downloadCard: "Share card", download: "Download", close: "Close", shareHint: "Right-click or use the Download button to save it.", copyLink: "Copy link", copied: "Link copied", traceHint: "Tap an icon to see the skill or trace name.",
    noRelic: "No Relics equipped.", emptyTitle: "Empty showcase",
    emptyBody: "The profile loaded, but no characters are on display. Set characters in Support or Starfaring Companions in-game, then log out briefly so it syncs.",
    passive: "Passive bonus", noLc: "No Light Cone equipped",
    hiddenTitle: "Character details are hidden.",
    hiddenBody: "Turn on Show Character Details in your in-game profile, then log out briefly so it syncs.",
    staleTitle: "Upstream failed.", staleBody: (age, reason) => `Showing stale cache, ${age} seconds old.` + (reason ? ` Reason: ${reason}` : ""),
    cooldown: "Refresh held by the 60 second cooldown.",
    notFound: ["UID not found.", "Double-check the 9 digit UID, or make sure the profile has been indexed."],
    rateLimit: ["Rate limited.", "Wait a moment and try again."],
    upstream: ["Mihomo is having trouble.", "Try again in a little while."],
    invalid: "Invalid input.", failed: (s) => `Failed (${s}).`, unexpected: "Something unexpected went wrong.",
    serverTitle: "Local server unreachable.", serverBody: "Make sure Uvicorn is still running, then try again.",
    uidError: "UID must be exactly 9 digits.",
  },
};
function tr() { return TEXT[langSelect.value] || TEXT.id; }
function applyStaticText() {
  checkButton.textContent = tr().check;
  document.querySelector('label[for="lang-select"]').textContent = tr().language;
  document.documentElement.lang = langSelect.value;
}

const state = {
  data: null,
  activeIndex: 0,
  activeUid: "",
  abort: null,
  requestSeq: 0,
  cooldownTimer: null,
  lockTimer: null,
};

function safeAssetUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === "https:" &&
      parsed.hostname === "raw.githubusercontent.com" &&
      parsed.pathname.startsWith("/Mar-7th/StarRailRes/")
    ) {
      return parsed.href;
    }
  } catch {
    return null;
  }
  return null;
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "className") {
      node.className = String(value);
    } else if (key === "open" && tag === "details") {
      node.open = Boolean(value);
    } else if (ALLOWED_ATTRS.has(key)) {
      node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(
      child instanceof Node ? child : document.createTextNode(String(child))
    );
  }
  return node;
}

function buildAssetImage(rawUrl, size, altText, fallbackLabel) {
  const safeUrl = safeAssetUrl(rawUrl);
  const initials = (fallbackLabel || "?").trim().slice(0, 2).toUpperCase() || "?";
  const placeholder = el(
    "span",
    {
      className: `icon-fallback icon-size-${size}`,
      role: "img",
      "aria-label": altText || initials,
    },
    initials
  );
  if (!safeUrl) return placeholder;
  const wrapper = el("span", { className: `icon-frame icon-size-${size}` });
  const img = el("img", {
    className: "icon-img",
    width: size,
    height: size,
    alt: altText || "",
    loading: "lazy",
    decoding: "async",
    referrerpolicy: "no-referrer",
  });
  img.addEventListener("error", () => wrapper.replaceChildren(placeholder), { once: true });
  img.src = safeUrl;
  wrapper.appendChild(img);
  return wrapper;
}

function elementClass(elementName) {
  return ELEMENT_CLASS_MAP[String(elementName || "").toLowerCase()] || "";
}

function buildBackdropImage(rawUrl, className) {
  const safeUrl = safeAssetUrl(rawUrl);
  if (!safeUrl) return null;
  const img = el("img", {
    className, alt: "", loading: "lazy", decoding: "async",
    referrerpolicy: "no-referrer", "aria-hidden": "true",
  });
  img.addEventListener("error", () => img.remove(), { once: true });
  img.src = safeUrl;
  return img;
}

const SPD_BREAKPOINTS = [
  [200, "200+"], [171.5, "172+"], [160, "160+"],
  [142.9, "143+"], [133.4, "134+"], [120, "120+"],
];

function spdBreakpoint(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  for (const [min, label] of SPD_BREAKPOINTS) {
    if (value >= min) return label;
  }
  return null;
}

function storageGet(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function storageSet(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* storage diblokir, abaikan */ }
}

function clearTimers() {
  if (state.cooldownTimer) window.clearInterval(state.cooldownTimer);
  if (state.lockTimer) window.clearInterval(state.lockTimer);
  state.cooldownTimer = null;
  state.lockTimer = null;
}

function setBusy(busy) {
  detailRegion.setAttribute("aria-busy", busy ? "true" : "false");
  checkButton.disabled = busy;
  if (busy) refreshButton.disabled = true;
}

function restoreForm() {
  document.body.classList.remove("welcome");
  if (form.parentElement !== topbar) topbar.appendChild(form);
}

function showOnboarding() {
  document.title = "Trailblazer Dossier - HSR Showcase Checker";
  profileRegion.replaceChildren();
  tabsRegion.replaceChildren();
  const formSlot = el("div", { className: "welcome-form-slot" });
  const preview = el("div", { className: "welcome-card", "aria-hidden": "true" },
    el("p", { className: "welcome-card-label" }, tr().preview),
    (() => { const img = buildBackdropImage("https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/image/character_preview/1401.png", "welcome-card-img"); if (img) { img.loading = "eager"; img.fetchPriority = "high"; } return img; })(),
    el("div", { className: "welcome-row welcome-row-name" },
      el("span", {}, "The Herta · Lv. 80/80 · E0"), el("b", { className: "welcome-val" }, buildAssetImage("https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/icon/element/Ice.png", 16, "", "Ice"), "Ice")),
    el("div", { className: "welcome-row" }, el("span", { className: "welcome-val" }, buildAssetImage("https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/icon/property/IconMaxHP.png", 16, "", "HP"), "HP"), el("b", {}, "3,114")),
    el("div", { className: "welcome-row" }, el("span", { className: "welcome-val" }, buildAssetImage("https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/icon/property/IconSpeed.png", 16, "", "SPD"), "SPD"), el("b", {}, "129.032")),
    el("div", { className: "welcome-row" },
      el("span", {}, "Relic set"), el("b", { className: "welcome-val" }, buildAssetImage("https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/icon/relic/122.png", 18, "", "Scholar"), "Scholar Lost in Erudition")));
  detailRegion.replaceChildren(
    el("section", { className: "welcome-hero" },
      el("div", { className: "welcome-copy" },
        el("p", { className: "brand-kicker" }, "Trailblazer Dossier"),
        el("h2", {}, tr().headline),
        el("p", { className: "welcome-lead" },
tr().lead),
        formSlot,
        el("p", { className: "welcome-note" },
          tr().note),
        el("p", { className: "welcome-credit" }, (() => { const a = el("a", {}, tr().about); a.href = "/about?lang=" + langSelect.value; return a; })())),
      preview)
  );
  formSlot.appendChild(form);
  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    preview.addEventListener("pointermove", (event) => {
      const rect = preview.getBoundingClientRect();
      const x = (event.clientX - rect.left) / rect.width - .5;
      const y = (event.clientY - rect.top) / rect.height - .5;
      preview.style.transform =
        `perspective(1000px) rotateY(${(-7 + x * 12).toFixed(2)}deg) rotateX(${(2 - y * 10).toFixed(2)}deg)`;
      preview.style.setProperty("--shine-x", `${((x + .5) * 100).toFixed(1)}%`);
      preview.style.setProperty("--shine-y", `${((y + .5) * 100).toFixed(1)}%`);
    });
    preview.addEventListener("pointerleave", () => {
      preview.style.transform = "";
    });
  }
  document.body.classList.add("welcome");
}

function showSkeleton() {
  detailRegion.replaceChildren(
    el("div", { className: "skeleton", "aria-label": tr().loading },
      el("div", { className: "skeleton-block" }),
      el("div", { className: "skeleton-block tall" }),
      el("div", { className: "skeleton-block tall" })
    )
  );
}

function showStatus(banners) {
  statusRegion.replaceChildren(...banners);
}

function banner(kind, title, message) {
  const children = [];
  if (title) children.push(el("strong", {}, title + " "));
  children.push(document.createTextNode(message));
  return el("div", { className: `banner banner-${kind}`, role: kind === "error" ? "alert" : "status" }, children);
}

function sourceBadge(meta) {
  if (!meta) return null;
  if (meta.source === "upstream") return el("span", { className: "badge" }, "Live · Mihomo");
  if (meta.source === "stale") {
    return el("span", { className: "badge badge-warn" }, `Cache lama · ${meta.cache_age_seconds} dtk`);
  }
  return el("span", { className: "badge" }, `Cache · ${meta.cache_age_seconds} dtk`);
}

function renderProfile(data) {
  const player = data.player || {};
  const active = (data.characters || [])[state.activeIndex];
  profileRegion.replaceChildren(
    el("div", { className: "profile" },
      buildBackdropImage(active?.preview_url, "profile-bg"),
      el("div", { className: "profile-shade", "aria-hidden": "true" }),
      el("div", { className: "profile-body" },
        buildAssetImage(player.avatar_icon_url, 76, `Avatar ${player.nickname || ""}`, player.nickname),
        el("div", { className: "profile-main" },
          el("p", { className: "profile-name" }, player.nickname || "(tanpa nama)"),
          el("p", { className: "profile-meta" },
            el("span", {}, `TL ${player.level ?? "?"} · EQ ${player.world_level ?? "?"}`),
            el("span", { className: "profile-uid" }, `UID ${player.uid || ""}`)),
          player.signature
            ? el("p", { className: "profile-bio" }, `Bio: ${player.signature}`)
            : null,
        )
      )
    )
  );
}

function renderTabs(data) {
  const characters = data.characters || [];
  if (!characters.length) {
    tabsRegion.replaceChildren();
    return;
  }
  const tablist = el("div", { className: "tablist", role: "tablist", "aria-label": tr().pickChar });
  characters.forEach((character, index) => {
    const tab = el("button", {
      className: `tab ${elementClass(character.element)}`,
      type: "button",
      role: "tab",
      id: `tab-${index}`,
      title: character.name || "",
      tabindex: index === state.activeIndex ? "0" : "-1",
      "aria-selected": index === state.activeIndex ? "true" : "false",
      "aria-controls": "character-panel",
    },
      el("span", { className: "tab-ring-wrap" },
        el("span", { className: "tab-ring" },
          buildAssetImage(character.icon_url, 54, "", character.name)),
        el("span", { className: "tab-level" }, String(character.level ?? "?"))),
      el("span", { className: "tab-label" }, character.name || "?")
    );
    tab.addEventListener("click", () => selectCharacter(index, true));
    tab.addEventListener("keydown", (event) => onTabKeydown(event, index));
    tablist.appendChild(tab);
  });
  const prevScroll = tabsRegion.querySelector(".tablist")?.scrollLeft || 0;
  tabsRegion.replaceChildren(tablist);
  tablist.scrollLeft = prevScroll;
}

function onTabKeydown(event, index) {
  const count = (state.data?.characters || []).length;
  if (!count) return;
  let next = null;
  if (event.key === "ArrowRight") next = (index + 1) % count;
  else if (event.key === "ArrowLeft") next = (index - 1 + count) % count;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = count - 1;
  if (next === null) return;
  event.preventDefault();
  selectCharacter(next, true);
  const tab = document.getElementById(`tab-${next}`);
  if (tab) tab.focus();
}

function selectCharacter(index, rerenderTabs) {
  state.activeIndex = index;
  if (!state.data) return;
  if (rerenderTabs) renderTabs(state.data);
  renderProfile(state.data);
  renderDetail(state.data);
}

function affixRow(affix, isMain) {
  if (!affix) return null;
  const count = Number(affix.count) || 0;
  const pips = [];
  if (!isMain && count > 1) {
    for (let i = 0; i < Math.min(count, 6); i += 1) pips.push("■");
  }
  return el("div", { className: `affix${isMain ? " affix-main" : ""}${!isMain && count >= 3 ? " affix-high" : ""}` },
    el("span", { className: "affix-name" }, buildAssetImage(affix.icon_url, 15, "", affix.name), `${isMain ? "MAIN " : ""}${affix.name || affix.field || ""}`),
    el("span", { className: "affix-value" },
      affix.display ?? "",
      !isMain && count > 1
        ? el("span", { className: "affix-count" }, ` x${count} `)
        : null,
      pips.length
        ? el("span", { className: "affix-pips", "aria-hidden": "true" }, pips.join(""))
        : null
    )
  );
}

function renderRelic(relic, character) {
  return el("article", { className: "relic" },
    el("div", { className: "relic-head" },
      buildAssetImage(relic.icon_url, 44, relic.name || relic.slot_name, relic.slot_name),
      el("span", { className: "relic-slot" }, relic.slot_name || `Slot ${relic.slot}`),
      el("span", { className: "relic-level" }, `+${relic.level ?? 0}`),
      (() => { const sc = character ? relicScore(character, relic) : null;
        return sc === null ? null : el("span", { className: "relic-score" }, sc.toFixed(1)); })()
    ),
    el("p", { className: "relic-name" }, relic.name || ""),
    affixRow(relic.main_affix, true),
    (relic.sub_affix || []).map((sub) => affixRow(sub, false))
  );
}

function renderSets(character) {
  const groups = new Map();
  for (const set of character.relic_sets || []) {
    if (!groups.has(set.name)) groups.set(set.name, []);
    groups.get(set.name).push(set);
  }
  if (!groups.size) return null;
  const items = [];
  for (const [name, tiers] of groups) {
    const label = `${name} (${tiers.map((t) => `${t.num}pc`).join(", ")})`;
    items.push(
      el("details", { className: "set-detail" },
        el("summary", {}, buildAssetImage(tiers[0]?.icon_url, 22, "", name), label),
        tiers.map((tier) => el("p", { className: "set-desc" }, `${tier.num}pc: ${tier.desc || ""}`))
      )
    );
  }
  return el("div", { className: "sets" },
    el("h3", { className: "section-title" }, "Relic Sets"),
    items
  );
}

let traceInfoEl = null;
function traceNode(iconUrl, level, label, size, major, desc) {
  const active = Number(level) > 0;
  const node = el("button", {
    type: "button",
    className: `trace-node${major ? " trace-major" : ""}${active ? "" : " trace-off"}`,
    title: label,
    "aria-label": label,
  },
    buildAssetImage(iconUrl, size, "", label),
    major && active ? el("span", { className: "trace-level" }, String(level)) : null
  );
  node.addEventListener("click", () => {
    document.querySelectorAll(".trace-node.trace-picked")
      .forEach((item) => item.classList.remove("trace-picked"));
    node.classList.add("trace-picked");
    if (traceInfoEl) {
      traceInfoEl.replaceChildren(el("strong", {}, label));
      if (desc) traceInfoEl.appendChild(el("span", { className: "trace-desc" }, desc));
    }
  });
  return node;
}

function renderSkills(data, character) {
  const trees = character.skill_trees || [];
  const skills = character.skills || [];
  if (!trees.length && !skills.length) return null;
  const byAnchor = new Map(trees.map((node) => [node.anchor, node]));
  const byId = new Map(trees.map((node) => [String(node.id), node]));
  const skillByType = new Map(
    skills.filter((skill) => skill.type_text).map((skill) => [skill.type_text, skill])
  );

  const descendants = (rootNode) => {
    const out = [];
    const queue = trees.filter((node) => String(node.parent) === String(rootNode?.id));
    while (queue.length) {
      const node = queue.shift();
      out.push(node);
      queue.push(...trees.filter((child) => String(child.parent) === String(node.id)));
    }
    return out.sort((x, y) => x.anchor.localeCompare(y.anchor));
  };

  const connector = () => el("span", { className: "trace-link", "aria-hidden": "true" });
  const joinNodes = (nodes) => {
    const out = [];
    nodes.forEach((node, index) => {
      if (index) out.push(connector());
      out.push(node);
    });
    return out;
  };

  const mainNode = (typeText, anchor) => {
    const skill = skillByType.get(typeText);
    const node = byAnchor.get(anchor);
    const level = skill?.level ?? node?.level ?? 0;
    return traceNode(
      skill?.icon_url || node?.icon_url, level,
      `${typeText}${skill?.name ? `: ${skill.name}` : ""} Lv ${level}`,
      42, true, skill?.desc);
  };
  const bonusNode = (anchor, label) => {
    const node = byAnchor.get(anchor);
    if (!node) return null;
    return traceNode(node.icon_url, node.level,
      `${label}${node.level ? "" : tr().inactive}`, 38, true);
  };
  const minorNode = (node) => traceNode(
    node.icon_url, node.level,
    `Stat Trace${node.level ? "" : tr().inactive}`, 26, false);

  const orphans = trees.filter((node) =>
    ["Point09", "Point18"].includes(node.anchor));
  const rows = [
    [mainNode("Basic ATK", "Point01"), ...orphans.map(minorNode)],
    [mainNode("Skill", "Point02"), bonusNode("Point06", "Bonus Ability 1"),
      ...descendants(byAnchor.get("Point06")).map(minorNode)],
    [mainNode("Ultimate", "Point03"), bonusNode("Point07", "Bonus Ability 2"),
      ...descendants(byAnchor.get("Point07")).map(minorNode)],
    [mainNode("Talent", "Point04"), bonusNode("Point08", "Bonus Ability 3"),
      ...descendants(byAnchor.get("Point08")).map(minorNode)],
  ];
  const extra = skills.filter((skill) =>
    skill.type_text && skill.level > 0 &&
    !["Basic ATK", "Skill", "Ultimate", "Talent", "Technique"].includes(skill.type_text));
  if (extra.length) {
    rows.push(extra.map((skill) => traceNode(
      skill.icon_url, skill.level,
      `${skill.type_text}: ${skill.name} Lv ${skill.level}`, 42, true, skill.desc)));
  }

  traceInfoEl = el("p", { className: "trace-info", "aria-live": "polite" },
    tr().traceHint);
  const shareBtn = el("button", { className: "share-btn share-primary", type: "button" }, tr().downloadCard);
  shareBtn.addEventListener("click", () => openSharePreview(data, character));
  const copyBtn = el("button", { className: "share-btn", type: "button" }, tr().copyLink);
  copyBtn.addEventListener("click", async () => {
    const url = `${location.origin}/uid/${state.activeUid}?lang=${langSelect.value}`;
    try { await navigator.clipboard.writeText(url); copyBtn.textContent = tr().copied; }
    catch { copyBtn.textContent = url; }
    setTimeout(() => { copyBtn.textContent = tr().copyLink; }, 2000);
  });
  return el("div", { className: "traces" },
    el("div", { className: "traces-head" },
      el("h3", { className: "section-title" }, "Skills & Traces"),
      el("div", { className: "share-row" }, shareBtn, copyBtn)
    ),
    el("div", { className: "trace-tree" },
      rows.map((row) =>
        el("div", { className: "trace-branch" },
          joinNodes(row.filter(Boolean))))
    ),
    traceInfoEl
  );
}

function renderStats(character) {
  const coreFields = ["hp", "atk", "def", "spd"];
  const core = [];
  const rest = [];
  for (const stat of character.stats || []) {
    if (coreFields.includes(stat.field) && !stat.percent && !core.some((s) => s.field === stat.field)) {
      core.push(stat);
    } else {
      rest.push(stat);
    }
  }
  core.sort((a, b) => coreFields.indexOf(a.field) - coreFields.indexOf(b.field));
  return el("div", {},
    core.length
      ? el("div", { className: "core-grid" },
          core.map((stat) => {
            const bp = stat.field === "spd" ? spdBreakpoint(stat.value) : null;
            return el("div", { className: "core-card" },
              el("span", { className: "core-label" },
                buildAssetImage(stat.icon_url, 16, "", stat.name),
                `${stat.name || stat.field}${bp ? ` · ${bp}` : ""}`),
              el("span", { className: "core-value" }, stat.display ?? ""),
              stat.base_display
                ? el("span", { className: "stat-parts" },
                    `${stat.base_display} + ${stat.bonus_display}`)
                : null
            );
          })
        )
      : null,
    rest.length
      ? el("div", { className: "stat-ledger" },
          rest.map((stat) =>
            el("div", { className: "stat-row" },
              el("span", { className: "stat-name" },
                buildAssetImage(stat.icon_url, 16, "", stat.name),
                stat.name || stat.field || ""),
              el("span", { className: "stat-value-wrap" },
                el("span", { className: "stat-value" }, stat.display ?? ""),
                stat.base_display
                  ? el("span", { className: "stat-parts" },
                      `${stat.base_display} + ${stat.bonus_display}`)
                  : null
              )
            )
          )
        )
      : null
  );
}

function renderRelicGroups(character) {
  const relics = character.relics || [];
  const cavern = relics.filter((r) => r.slot >= 1 && r.slot <= 4);
  const planar = relics.filter((r) => r.slot === 5 || r.slot === 6);
  const other = relics.filter((r) => !(r.slot >= 1 && r.slot <= 6));
  const block = (title, list) => list.length
    ? el("div", { className: "relic-group" },
        el("h3", { className: "section-title" }, `${title} (${list.length})`),
        el("div", { className: "relic-grid" }, list.map((r) => renderRelic(r, character)))
      )
    : null;
  if (!relics.length) {
    return el("div", {},
      el("h3", { className: "section-title" }, "Relics (0)"),
      el("p", { className: "profile-meta" }, tr().noRelic)
    );
  }
  return el("div", {},
    block("Cavern Relics", cavern),
    block("Planar Ornaments", planar),
    block("Relics Lainnya", other)
  );
}


// Skor Relic SRS-M, bobot dari Mar-7th/StarRailScore (diambil dari GitHub raw).
let scoreTable = null;
fetch("https://raw.githubusercontent.com/Mar-7th/StarRailScore/master/score.json")
  .then((r) => (r.ok ? r.json() : null))
  .then((table) => { scoreTable = table; if (state.data) renderDetail(state.data); })
  .catch(() => { scoreTable = null; });
const SRS_FIELD = {
  "hp|false": "HPDelta", "atk|false": "AttackDelta", "def|false": "DefenceDelta",
  "hp|true": "HPAddedRatio", "atk|true": "AttackAddedRatio", "def|true": "DefenceAddedRatio",
  "spd|false": "SpeedDelta", "crit_rate|true": "CriticalChanceBase",
  "crit_dmg|true": "CriticalDamageBase", "break_dmg|true": "BreakDamageAddedRatioBase",
  "effect_hit|true": "StatusProbabilityBase", "effect_res|true": "StatusResistanceBase",
  "heal_rate|true": "HealRatioBase", "sp_rate|true": "SPRatioBase",
  "physical_dmg|true": "PhysicalAddedRatio", "fire_dmg|true": "FireAddedRatio",
  "ice_dmg|true": "IceAddedRatio", "lightning_dmg|true": "ThunderAddedRatio",
  "wind_dmg|true": "WindAddedRatio", "quantum_dmg|true": "QuantumAddedRatio",
  "imaginary_dmg|true": "ImaginaryAddedRatio",
};
function relicScore(character, relic) {
  const table = scoreTable?.[String(character.id)];
  if (!table || !relic) return null;
  const mainField = SRS_FIELD[`${relic.main_affix.field}|${relic.main_affix.percent}`];
  const mainWeight = table.main?.[String(relic.slot)]?.[mainField] ?? 0;
  const mainScore = ((relic.level ?? 0) + 1) / 16 * mainWeight;
  let subRaw = 0;
  for (const affix of relic.sub_affix || []) {
    const field = SRS_FIELD[`${affix.field}|${affix.percent}`];
    const weight = table.weight?.[field] ?? 0;
    subRaw += ((affix.count ?? 0) + (affix.step ?? 0) * 0.1) * weight;
  }
  const subScore = table.max ? subRaw / table.max : 0;
  return Math.sqrt(Math.max(0, mainScore * 0.5 + subScore * 0.5)) * 100;
}
function characterScore(character) {
  const relics = character.relics || [];
  if (!scoreTable?.[String(character.id)] || !relics.length) return null;
  const scores = relics.map((r) => relicScore(character, r)).filter((v) => v !== null);
  if (!scores.length) return null;
  return scores.reduce((a, b) => a + b, 0) / scores.length;
}
function critValue(character) {
  let cv = 0;
  for (const relic of character.relics || []) {
    for (const affix of relic.sub_affix || []) {
      if (affix.field === "crit_rate") cv += affix.value * 100 * 2;
      if (affix.field === "crit_dmg") cv += affix.value * 100;
    }
  }
  return cv;
}


function renderRollLedger(character) {
  const groups = [
    ["CRIT", ["crit_rate", "crit_dmg"]],
    ["ATK", ["atk"]],
    ["SPD", ["spd"]],
    ["Break/EHR", ["break_dmg", "effect_hit"]],
    ["HP/DEF/RES", ["hp", "def", "effect_res"]],
  ].map(([label, fields]) => {
    let rolls = 0;
    for (const relic of character.relics || []) {
      for (const affix of relic.sub_affix || []) {
        if (fields.includes(affix.field)) rolls += affix.count ?? 0;
      }
    }
    return { label, rolls };
  }).sort((a, b) => b.rolls - a.rolls);
  if (!groups.some((g) => g.rolls > 0)) return null;
  const spd = (character.stats || []).find((st) => st.field === "spd");
  const spdValue = spd ? spd.value : null;
  const marks = [90, 120, 134, 143, 160, 200];
  const nextMark = spdValue === null ? null : marks.find((m) => spdValue < m);
  return el("div", { className: "roll-ledger" },
    el("h3", { className: "section-title" }, "Stat Distribution"),
    groups.map((g) => el("div", { className: "ledger-row" },
      el("span", { className: "ledger-label" }, g.label),
      el("span", { className: "ledger-dots", "aria-hidden": "true" },
        Array.from({ length: Math.floor(g.rolls / 2) }, () => el("i", { className: "dot-full" })),
        g.rolls % 2 ? el("i", { className: "dot-half" }) : null),
      el("span", { className: "ledger-rolls" }, `${g.rolls} rolls`)
    )),
    spdValue === null ? null : (() => {
      // Skala per segmen biar 134 dan 143 tidak mepet.
      const pct = (v) => {
        if (v <= marks[0]) return 0;
        for (let i = 1; i < marks.length; i++) {
          if (v <= marks[i]) {
            const seg = (v - marks[i - 1]) / (marks[i] - marks[i - 1]);
            return (i - 1 + seg) / (marks.length - 1) * 100;
          }
        }
        return 100;
      };
      const track = el("div", { className: "spd-track" });
      const fill = el("div", { className: "spd-fill" });
      fill.style.width = `${pct(spdValue)}%`;
      track.append(fill);
      for (const mark of marks) {
        const dot = el("span", { className: `spd-dot${spdValue >= mark ? " spd-hit" : ""}` },
          spdValue >= mark ? "✓" : "");
        dot.style.left = `${pct(mark)}%`;
        const label = el("span", { className: "spd-mark" }, String(mark));
        label.style.left = `${pct(mark)}%`;
        track.append(dot, label);
      }
      return el("div", { className: "spd-block" },
        el("p", { className: "ledger-spd" },
          `Speed Breakpoints · SPD ${spdValue.toFixed(1)}` + (nextMark
            ? ` · next ${nextMark} (${(nextMark - spdValue).toFixed(1)} to go)` : "")),
        track);
    })()
  );
}

function renderDetail(data) {
  const characters = data.characters || [];
  if (!characters.length) {
    detailRegion.replaceChildren(
      el("div", { className: "onboarding" },
        el("h2", {}, tr().emptyTitle),
        el("p", {},
tr().emptyBody)
      )
    );
    return;
  }
  const character = characters[Math.min(state.activeIndex, characters.length - 1)];
  const lc = character.light_cone;

  const body = el("div", { className: "detail-body" },
    el("h2", { className: "char-name" }, character.name || "?"),
    el("div", { className: "char-meta" },
      el("span", { className: "meta-stars", "aria-label": `${character.rarity ?? "?"} star` },
        "★".repeat(Math.max(0, Math.min(5, character.rarity || 0)))),
      el("span", { className: "meta-level" }, `Lv. ${character.level ?? "?"}/80`),
      el("span", { className: "meta-eidolon" }, `E${character.rank ?? 0}`),
      (character.rank_icon_urls || []).length
        ? el("span", {
            className: "eidolon-row",
            title: `Eidolon ${character.rank ?? 0}`,
            "aria-label": `Eidolon ${character.rank ?? 0} dari 6`,
          },
            character.rank_icon_urls.slice(0, 6).map((url, index) =>
              el("span", {
                className: `eidolon-node${index < (character.rank || 0) ? " eidolon-on" : ""}`,
                title: `E${index + 1}`,
              }, buildAssetImage(url, 24, "", `E${index + 1}`))
            )
          )
        : null,
      el("span", {
        className: "meta-icons",
        title: `${character.path || ""} · ${character.element || ""}`,
        "aria-label": `Path ${character.path || ""}, Element ${character.element || ""}`,
      },
        buildAssetImage(character.path_icon_url, 20, "", character.path),
        buildAssetImage(character.element_icon_url, 20, "", character.element)
      )
    ),
    (() => {
      const score = characterScore(character);
      if (score === null) return null;
      return el("div", { className: "score-row" },
        el("div", { className: "score-main" },
          el("span", { className: "score-label" }, "Relic Score"),
          el("span", { className: "score-value" }, score.toFixed(1)),
          el("span", { className: "score-sub" }, `CV ${critValue(character).toFixed(1)}`)
        ),
        (() => { const bar = el("div", { className: "score-bar" });
          const fill = el("div", { className: "score-fill" });
          fill.style.width = `${Math.min(100, score).toFixed(1)}%`;
          bar.append(fill); return bar; })()
      );
    })(),
    lc
      ? el("details", { className: "light-cone lc-detail" },
          el("summary", { className: "lc-summary" },
            buildAssetImage(lc.icon_url, 56, lc.name, lc.name),
            el("div", {},
              el("p", { className: "lc-label" }, "Light Cone"),
              el("p", { className: "lc-name" }, lc.name || "?"),
              el("p", { className: "lc-meta" },
                `Lv ${lc.level ?? "?"} · S${lc.rank ?? "?"} · ${lc.rarity ?? "?"}★`)
            )
          ),
          el("div", { className: "lc-body" },
            (lc.attributes || []).map((stat) =>
              el("div", { className: "stat-row" },
                el("span", { className: "stat-name" },
                  buildAssetImage(stat.icon_url, 16, "", stat.name), stat.name),
                el("span", { className: "stat-value" }, stat.display))),
            (lc.properties || []).length
              ? el("p", { className: "lc-passive-title" }, tr().passive)
              : null,
            (lc.properties || []).map((stat) =>
              el("div", { className: "stat-row" },
                el("span", { className: "stat-name" },
                  buildAssetImage(stat.icon_url, 16, "", stat.name), stat.name),
                el("span", { className: "stat-value" }, stat.display)))
          )
        )
      : el("div", { className: "light-cone light-cone-empty" },
          el("p", {}, tr().noLc)
        ),
    renderStats(character),
    renderSets(character),
    renderRelicGroups(character),
    renderRollLedger(character),
    renderSkills(data, character)
  );

  detailRegion.replaceChildren(
    el("article", {
      className: `detail ${elementClass(character.element)}`,
      id: "character-panel",
      role: "tabpanel",
      "aria-labelledby": `tab-${state.activeIndex}`,
    },
      buildBackdropImage(character.preview_url, "detail-hero"),
      el("div", { className: "detail-shade", "aria-hidden": "true" }),
      body
    )
  );
}

function applyCooldown(meta) {
  clearTimers();
  refreshButton.disabled = false;
  if (!meta || !meta.cooldown_active) return;
  let remaining = Math.max(0, 60 - (meta.cache_age_seconds || 0));
  if (!remaining) return;
  refreshButton.disabled = true;
  const tick = () => {
    refreshButton.textContent = `Refresh (${remaining})`;
    if (remaining <= 0) {
      window.clearInterval(state.cooldownTimer);
      state.cooldownTimer = null;
      refreshButton.disabled = false;
      refreshButton.textContent = "Refresh";
      return;
    }
    remaining -= 1;
  };
  tick();
  state.cooldownTimer = window.setInterval(tick, 1000);
}

function lockButtons(seconds) {
  clearTimers();
  let remaining = seconds;
  checkButton.disabled = true;
  refreshButton.disabled = true;
  const tick = () => {
    checkButton.textContent = remaining > 0 ? `${tr().check} (${remaining})` : tr().check;
    if (remaining <= 0) {
      window.clearInterval(state.lockTimer);
      state.lockTimer = null;
      checkButton.disabled = false;
      refreshButton.disabled = !state.data;
      return;
    }
    remaining -= 1;
  };
  tick();
  state.lockTimer = window.setInterval(tick, 1000);
}

function renderData(data, previousCharId) {
  restoreForm();
  uidInput.value = "";
  if (data.player && data.player.nickname) document.title = `${data.player.nickname} - Trailblazer Dossier`;
  state.data = data;
  const preserved = previousCharId
    ? (data.characters || []).findIndex((c) => String(c.id) === String(previousCharId))
    : -1;
  state.activeIndex = preserved >= 0 ? preserved : 0;
  const banners = [];
  const meta = data.meta || {};
  if (data.player && data.player.is_display === false) {
    banners.push(banner("warn", tr().hiddenTitle,
      tr().hiddenBody));
  }
  if (meta.source === "stale") {
    banners.push(banner("warn", tr().staleTitle,
tr().staleBody(meta.cache_age_seconds, meta.stale_reason)));
  } else if (meta.cooldown_active) {
    banners.push(banner("warn", tr().cooldown, ""));
  }
  showStatus(banners);
  renderProfile(data);
  renderTabs(data);
  renderDetail(data);
  applyCooldown(meta);
}

function errorMessage(status, payload) {
  const code = payload?.error?.code || "";
  const message = payload?.error?.message || "";
  if (code === "player_not_found") {
    return tr().notFound;
  }
  if (code === "upstream_rate_limit" || code === "local_rate_limit") {
    return [tr().rateLimit[0], message || tr().rateLimit[1]];
  }
  if (code === "upstream_unavailable") {
    return [tr().upstream[0], message || tr().upstream[1]];
  }
  if (code === "invalid_input" || code === "invalid_query") {
    return [tr().invalid, message];
  }
  return [tr().failed(status), message || tr().unexpected];
}

async function fetchProfile(uid, lang, refresh) {
  if (state.abort) state.abort.abort();
  const controller = new AbortController();
  state.abort = controller;
  const seq = ++state.requestSeq;
  const previousCharId = uid === state.activeUid
    ? state.data?.characters?.[state.activeIndex]?.id
    : null;
  setBusy(true);
  showStatus([]);
  if (!state.data) { restoreForm(); showSkeleton(); }
  try {
    const params = new URLSearchParams({ lang, refresh: refresh ? "true" : "false" });
    const response = await fetch(`/api/check/${encodeURIComponent(uid)}?${params}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    const payload = await response.json().catch(() => null);
    if (seq !== state.requestSeq) return;
    if (!response.ok) {
      const [title, message] = errorMessage(response.status, payload);
      showStatus([banner("error", title, message)]);
      if (!state.data) showOnboarding();
      const retryAfter = payload?.error?.retry_after;
      if (response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0) {
        lockButtons(Math.min(retryAfter, 300));
      }
      return;
    }
    state.activeUid = uid;
    storageSet("hsr_last_uid", uid);
    storageSet("hsr_last_lang", lang);
    renderData(payload, previousCharId);
  } catch (error) {
    if (error.name === "AbortError" || seq !== state.requestSeq) return;
    showStatus([banner("error", tr().serverTitle,
      tr().serverBody)]);
    if (!state.data) showOnboarding();
  } finally {
    if (seq === state.requestSeq) {
      setBusy(false);
      if (!state.lockTimer && !state.cooldownTimer) {
        refreshButton.disabled = !state.data;
      }
    }
  }
}

function validUid(value) {
  return /^[0-9]{9}$/.test(value);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const uid = uidInput.value.trim();
  if (!validUid(uid)) {
    uidError.textContent = tr().uidError;
    uidError.hidden = false;
    uidInput.focus();
    return;
  }
  uidError.hidden = true;
  history.pushState(null, "", `/uid/${uid}?lang=${langSelect.value}`);
  fetchProfile(uid, langSelect.value, false);
});

refreshButton.addEventListener("click", () => {
  const uid = state.activeUid || uidInput.value.trim();
  if (!validUid(uid)) return;
  fetchProfile(uid, langSelect.value, true);
});

langSelect.addEventListener("change", () => {
  storageSet("hsr_last_lang", langSelect.value);
  applyStaticText();
  const currentUid = location.pathname.match(/^\/uid\/(\d{9})\/?$/i)?.[1];
  history.replaceState(null, "", currentUid ? `/uid/${currentUid}?lang=${langSelect.value}` : `/?lang=${langSelect.value}`);
  if (!state.data) showOnboarding();
  const uid = state.activeUid || currentUid || uidInput.value.trim();
  if (state.data && validUid(uid)) fetchProfile(uid, langSelect.value, false);
});

const savedUid = storageGet("hsr_last_uid");
const savedLang = storageGet("hsr_last_lang");
if (savedUid && validUid(savedUid)) uidInput.value = savedUid;
if (savedLang === "en" || savedLang === "id") langSelect.value = savedLang;
const queryLang = new URLSearchParams(location.search).get("lang");
if (queryLang === "en" || queryLang === "id") langSelect.value = queryLang;
applyStaticText();
const pathUid = location.pathname.match(/^\/uid\/(\d{9})\/?$/i)?.[1];
if (pathUid) {
  if (!location.pathname.startsWith("/uid/")) history.replaceState(null, "", `/uid/${pathUid}?lang=${langSelect.value}`);
  uidInput.value = pathUid;
  fetchProfile(pathUid, langSelect.value, false);
} else {
  showOnboarding();
}
window.addEventListener("popstate", () => {
  const uid = location.pathname.match(/^\/uid\/(\d{9})\/?$/i)?.[1];
  if (uid) {
    uidInput.value = uid;
    fetchProfile(uid, langSelect.value, false);
  } else {
    state.data = null;
    showStatus([]);
    refreshButton.disabled = true;
    showOnboarding();
  }
});

brandHome.addEventListener("click", () => {
  if (state.abort) state.abort.abort();
  clearTimers();
  state.data = null;
  state.activeUid = "";
  showStatus([]);
  refreshButton.disabled = true;
  history.pushState(null, "", `/?lang=${langSelect.value}`);
  applyStaticText();
showOnboarding();
  window.scrollTo({ top: 0 });
});

// Dropdown bahasa custom: hover kebuka di desktop, klik/ketuk dan keyboard tetap jalan.
const langDropdown = document.getElementById("lang-dropdown");
const langButton = document.getElementById("lang-button");
const langButtonLabel = document.getElementById("lang-button-label");
const langMenu = document.getElementById("lang-menu");
function syncLangButton() {
  langButtonLabel.textContent = langSelect.value.toUpperCase();
  for (const item of langMenu.children) {
    item.setAttribute("aria-selected", item.dataset.lang === langSelect.value ? "true" : "false");
  }
}
function setLangMenu(open) {
  langDropdown.classList.toggle("open", open);
  langButton.setAttribute("aria-expanded", open ? "true" : "false");
}
langButton.addEventListener("click", () => setLangMenu(!langDropdown.classList.contains("open")));
langDropdown.addEventListener("mouseenter", () => { if (window.matchMedia("(hover: hover)").matches) setLangMenu(true); });
langDropdown.addEventListener("mouseleave", () => setLangMenu(false));
document.addEventListener("click", (event) => { if (!langDropdown.contains(event.target)) setLangMenu(false); });
langMenu.addEventListener("click", (event) => {
  const item = event.target.closest("[data-lang]");
  if (!item) return;
  langSelect.value = item.dataset.lang;
  syncLangButton();
  setLangMenu(false);
  langSelect.dispatchEvent(new Event("change"));
});
langButton.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
    event.preventDefault(); setLangMenu(true);
    langMenu.querySelector(`[data-lang="${langSelect.value}"]`)?.focus();
  }
  if (event.key === "Escape") setLangMenu(false);
});
langMenu.addEventListener("keydown", (event) => {
  const items = [...langMenu.children];
  const index = items.indexOf(document.activeElement);
  if (event.key === "ArrowDown") { event.preventDefault(); items[(index + 1) % items.length].focus(); }
  if (event.key === "ArrowUp") { event.preventDefault(); items[(index - 1 + items.length) % items.length].focus(); }
  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); document.activeElement.click(); langButton.focus(); }
  if (event.key === "Escape") { setLangMenu(false); langButton.focus(); }
});
syncLangButton();

// Kartu share: PNG digenerate di browser, tanpa server.
function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function buildShareCanvas(data, character) {
  const W = 1200, H = 984;
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#10141D"; ctx.fillRect(0, 0, W, H);
  const preview = await loadImage(character.preview_url);
  if (preview) {
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, 384, H); ctx.clip();
    ctx.drawImage(preview, -60, 0, 504, 686);
    const fade = ctx.createLinearGradient(300, 0, 384, 0);
    fade.addColorStop(0, "rgba(16,20,29,0)"); fade.addColorStop(1, "rgba(16,20,29,1)");
    ctx.fillStyle = fade; ctx.fillRect(300, 0, 84, H);
    ctx.restore();
  }
  const x = 420, right = W - 36;
  ctx.fillStyle = "#F2EDE3"; ctx.font = "800 44px Arial";
  ctx.fillText(character.name || "?", x, 62);
  ctx.fillStyle = "#D9A441"; ctx.font = "24px Arial";
  ctx.fillText("★".repeat(Math.max(0, Math.min(5, character.rarity || 0))), x, 102);
  ctx.fillStyle = "#F2EDE3"; ctx.font = "700 24px Arial";
  ctx.fillText(`Lv. ${character.level ?? "?"}/80  E${character.rank ?? 0}`, x + 150, 102);
  const shareScore = characterScore(character);
  if (shareScore !== null) {
    ctx.fillStyle = "#D9A441"; ctx.font = "800 24px Arial";
    const label = `Relic Score ${shareScore.toFixed(1)}`;
    ctx.fillText(label, right - ctx.measureText(label).width, 62);
  }
  let ix = x + 330;
  for (const url of (character.rank_icon_urls || []).slice(0, 6)) {
    const icon = await loadImage(url);
    if (icon) ctx.drawImage(icon, ix, 78, 30, 30);
    ix += 38;
  }
  const pathIcon = await loadImage(character.path_icon_url);
  const elIcon = await loadImage(character.element_icon_url);
  if (pathIcon) ctx.drawImage(pathIcon, ix + 8, 78, 30, 30);
  if (elIcon) ctx.drawImage(elIcon, ix + 46, 78, 30, 30);
  const box = (bx, by, bw, bh) => {
    ctx.strokeStyle = "#2A3240"; ctx.fillStyle = "rgba(23,30,44,0.72)";
    ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 12); ctx.fill(); ctx.stroke();
  };
  let y = 128;
  const lc = character.light_cone;
  if (lc) {
    box(x, y, right - x, 108);
    const lcIcon = await loadImage(lc.icon_url);
    if (lcIcon) ctx.drawImage(lcIcon, x + 16, y + 18, 72, 72);
    ctx.fillStyle = "#D9A441"; ctx.font = "700 18px Arial";
    ctx.fillText("L I G H T   C O N E", x + 104, y + 36);
    ctx.fillStyle = "#F2EDE3"; ctx.font = "800 27px Arial";
    ctx.fillText(lc.name || "?", x + 104, y + 68);
    ctx.fillStyle = "#C9CFDA"; ctx.font = "20px Arial";
    ctx.fillText(`Lv ${lc.level ?? "?"} · S${lc.rank ?? "?"} · ${lc.rarity ?? "?"}★`, x + 104, y + 94);
    y += 130;
  }
  const coreFields = ["hp", "atk", "def", "spd"];
  const core = coreFields.map((f) => (character.stats || []).find((s) => s.field === f && !s.percent)).filter(Boolean);
  const cardW = (right - x - 36) / 4;
  for (let i = 0; i < core.length; i++) {
    const stat = core[i], bx = x + i * (cardW + 12);
    box(bx, y, cardW, 104);
    const icon = await loadImage(stat.icon_url);
    if (icon) {
      ctx.save(); ctx.globalAlpha = 0.16;
      ctx.beginPath(); ctx.roundRect(bx, y, cardW, 104, 12); ctx.clip();
      ctx.drawImage(icon, bx + cardW - 68, y + 16, 76, 76);
      ctx.restore();
      ctx.drawImage(icon, bx + 14, y + 14, 22, 22);
    }
    ctx.fillStyle = "#C9CFDA"; ctx.font = "20px Arial";
    ctx.fillText(stat.name, bx + 44, y + 32);
    ctx.fillStyle = "#F2EDE3"; ctx.font = "800 31px Arial";
    ctx.fillText(stat.display, bx + 14, y + 68);
    ctx.fillStyle = "#8B94A7"; ctx.font = "17px Arial";
    if (stat.base_display) ctx.fillText(`${stat.base_display} + ${stat.bonus_display}`, bx + 14, y + 92);
  }
  y += 138;
  const rest = (character.stats || []).filter((s) => !core.includes(s)).slice(0, 8);
  const colW = (right - x - 28) / 2;
  for (let i = 0; i < rest.length; i++) {
    const stat = rest[i];
    const bx = x + (i % 2) * (colW + 28), by = y + Math.floor(i / 2) * 74;
    const icon = await loadImage(stat.icon_url);
    if (icon) ctx.drawImage(icon, bx, by - 20, 22, 22);
    ctx.fillStyle = "#C9CFDA"; ctx.font = "20px Arial";
    const label = stat.name || "";
    if (label === "Energy Regeneration Rate") {
      ctx.fillText("Energy Regeneration", bx + 30, by - 10);
      ctx.fillText("Rate", bx + 30, by + 16);
    } else {
      ctx.fillText(label, bx + 30, by);
    }
    ctx.fillStyle = "#F2EDE3"; ctx.font = "800 23px Arial";
    const w = ctx.measureText(stat.display).width;
    ctx.fillText(stat.display, bx + colW - w, by);
    if (stat.base_display) {
      ctx.fillStyle = "#8B94A7"; ctx.font = "16px Arial";
      const parts = `${stat.base_display} + ${stat.bonus_display}`;
      ctx.fillText(parts, bx + colW - ctx.measureText(parts).width, by + 24);
    }
  }
  y += Math.ceil(rest.length / 2) * 74 + 26;
  const grouped = new Map();
  for (const set of character.relic_sets || []) {
    if (!grouped.has(set.name)) grouped.set(set.name, { ...set, nums: [] });
    grouped.get(set.name).nums.push(set.num);
  }
  const planarNames = new Set((character.relics || []).filter((r) => r.slot >= 5).map((r) => r.set_name));
  const drawSets = async (title, sets) => {
    if (!sets.length) return;
    ctx.fillStyle = "#D9A441"; ctx.font = "700 19px Arial";
    ctx.fillText(title, x, y);
    y += 14;
    for (const set of sets) {
      box(x, y, right - x, 52);
      const icon = await loadImage(set.icon_url);
      if (icon) {
        ctx.save(); ctx.globalAlpha = 0.18;
        ctx.beginPath(); ctx.roundRect(x, y, right - x, 52, 12); ctx.clip();
        ctx.drawImage(icon, right - 64, y - 8, 68, 68);
        ctx.restore();
        ctx.drawImage(icon, x + 14, y + 10, 32, 32);
      }
      ctx.fillStyle = "#F2EDE3"; ctx.font = "700 22px Arial";
      ctx.fillText(`${set.name} (${set.nums.map((n) => `${n}pc`).join(", ")})`, x + 60, y + 34);
      y += 68;
    }
    y += 18;
  };
  const allSets = [...grouped.values()];
  await drawSets("R E L I C   S E T S", allSets.filter((s) => !planarNames.has(s.name)));
  await drawSets("P L A N A R   O R N A M E N T S", allSets.filter((s) => planarNames.has(s.name)));
  ctx.fillStyle = "#C9CFDA"; ctx.font = "21px Arial";
  ctx.fillText(`${data.player?.nickname || ""} · TL ${data.player?.level ?? "?"}`, 28, H - 26);
  ctx.fillStyle = "#D9A441"; ctx.font = "800 22px Arial";
  const site = "hsr.iamdane.me";
  ctx.fillText(site, right - ctx.measureText(site).width, H - 26);
  return canvas;
}

async function openSharePreview(data, character) {
  const canvas = await buildShareCanvas(data, character);
  canvas.className = "share-preview-img";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", character.name || "");
  const img = canvas;
  const dl = el("button", { className: "share-btn share-primary", type: "button" }, tr().download);
  dl.addEventListener("click", () => {
    const a = document.createElement("a");
    a.download = `trailblazer-${(character.name || "character").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`;
    canvas.toBlob((blob) => {
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    }, "image/png");
  });
  const close = el("button", { className: "share-btn", type: "button" }, tr().close);
  const overlay = el("div", { className: "share-overlay", role: "dialog", "aria-modal": "true" },
    el("div", { className: "share-modal" },
      el("p", { className: "share-hint" }, tr().shareHint),
      img,
      el("div", { className: "share-row" }, dl, close)
    )
  );
  const dismiss = () => { overlay.remove(); document.removeEventListener("keydown", onKey); };
  const onKey = (e) => { if (e.key === "Escape") dismiss(); };
  close.addEventListener("click", dismiss);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) dismiss(); });
  document.addEventListener("keydown", onKey);
  document.body.append(overlay);
  close.focus();
}
