# Trailblazer Dossier: Worker publik

Versi go-live Cloudflare Workers. Folder lama proyek (CLI Python dan
server FastAPI lokal) tidak diubah; folder ini hidup berdampingan.
`worker.js` adalah port 1:1 `build_output` dan format angka dari
`checker.py`, ditambah lapisan publik: Cache API, rate limit, circuit
breaker, dan header keamanan. Nol dependensi runtime.

## Arsitektur

- `GET /`, `/uid/{uid}`, `/UID/{uid}`: halaman `index.html` dari
  Workers Static Assets (binding `ASSETS`, direktori `../static`).
  UID tidak disisipkan ke HTML, halaman membaca pathname sendiri.
- `GET /static/*`: diteruskan ke assets tanpa prefix `static/`, karena
  `index.html` mereferensi `/static/app.js` dan `/static/styles.css`.
- `GET /api/check/{uid}?lang=en|id&refresh=true&char=nama`: JSON kontrak
  yang sama dengan server lokal, meta berisi `source`,
  `cache_age_seconds`, `cooldown_active`, `stale`, `lang`.
- `GET /health`: `{"status":"ok"}` saja. `GET /robots.txt`: disallow
  `/api/` dan `/uid/`. `/docs`, `/redoc`, `/openapi.json`: 404.
- Cache API `caches.default`, kunci internal per UID dan bahasa.
  Segar 300 detik, cooldown refresh publik 120 detik, stale-if-error
  maksimal 24 jam untuk kegagalan jaringan, 429, 5xx, 424, dan payload
  invalid (bukan 400/404), negative cache 404 selama 120 detik.
- Rate limit per isolate: umum 12/60 detik per IP, cache-miss 4/60
  detik per IP, refresh 2/60 detik per IP, global upstream 25/60 detik.
- Circuit breaker: 5 kegagalan beruntun dalam 60 detik membuka sirkuit
  30 detik (atau Retry-After, dibatasi 120 detik), lalu satu probe
  half-open.
- Keamanan: validasi UID 9 digit, lang allowlist, `char` maksimal 64
  karakter, tolak `Sec-Fetch-Site: cross-site` di `/api/`, Origin harus
  sama host bila hadir, tanpa CORS, CSP ketat, HSTS bertahap mulai
  `max-age=300`, `X-Robots-Tag: noindex` untuk `/api/` dan `/uid/`.
  Log tidak menulis UID atau IP mentah.

## Batas platform yang harus diingat

- Rate limit, circuit breaker, dan single-flight hidup di memori
  isolate, jadi bukan batas global. Banyak PoP dan isolate berarti
  angkanya perkiraan. Penegakan keras anti-enumerasi harus di WAF edge.
- Cache API per PoP: stale 24 jam dan negative cache hanya berlaku di
  PoP yang sama. Cukup buat skala proyek ini, jangan diklaim global.
- Kuota Workers Free 100.000 request per hari per akun, gabungan semua
  project di akun yang sama.

## Tes

    node --test worker/test.mjs

Fixture `fixture.json` sintetis, bukan data akun asli. Output
`buildOutput` JS sudah dibandingkan identik dengan `checker.py`
`build_output` atas fixture yang sama untuk bahasa en dan id.

## Status publik (27 Des 2026)

Sudah live di https://hsr.iamdane.me, workers.dev tetap jalan
sebagai alamat cadangan. Keputusan pemilik yang berlaku:

1. `static/bg-train.jpg` (key visual resmi HoYoverse) dan
   `static/favicon.png` (fanart Pom-Pom) dipakai apa adanya di
   publik. Keduanya tetap gitignored, jadi deploy assets harus
   mengambilnya dari salinan lokal, bukan dari repo.
2. Atribusi bentuk halaman `/about` dua bahasa, link mungil di
   welcome. Isinya kredit Mihomo, StarRailRes AGPL-3.0, disclaimer
   non-afiliasi HoYoverse, kontak takedown lewat iamdane.me.
   Aset gambar dimuat langsung dari GitHub raw, tidak dibundel.
3. WAF edge aktif di zone iamdane.me, khusus host ini: custom rule
   blokir Sec-Fetch-Site cross-site ke /api/, rate limiting rule
   10 request per 10 detik per IP ke /api/check/ aksi Block
   10 detik. /health tidak kena keduanya.
4. HSTS mulai `max-age=300`, naikkan ke
   `max-age=31536000; includeSubDomains` setelah stabil 7 hari
   (target awal Jan 2027).
5. Uptime monitor eksternal belum dipasang, menyusul. Turnstile
   hanya dipasang bila bot terbukti lolos WAF.
