# DESIGN.md: HSR Showcase Checker (Web UI Lokal)

Dokumen ini menjelaskan desain web UI yang sudah jadi, batasan yang tidak
boleh dilanggar, dan ruang bebas buat mengusulkan alternatif. Tujuannya:
AI atau desainer lain bisa membuat arah visual baru tanpa menebak konteks,
tanpa merusak kontrak data, dan tanpa jatuh ke template generik.

Status saat dokumen ini ditulis (26 Desember 2026): Tahap 2 sudah jalan
di laptop pemilik. Backend FastAPI lokal, frontend vanilla satu origin.
Desain sekarang dinilai "lumayan" oleh pemilik, jadi alternatif yang
lebih berkarakter memang dicari, bukan sekadar ganti warna.

## 1. Produk dan pengguna

- Tool pribadi lokal buat mengecek karakter Honkai: Star Rail yang
  dipajang di profil (showcase) lewat UID publik 9 digit.
- Tanpa login, tanpa cookie akun. Data dari API komunitas Mihomo.
- Yang terbaca maksimal 8 karakter showcase (Support + Starfaring
  Companions), bukan seluruh roster.
- Pengguna tunggal: pemiliknya sendiri, mahasiswa, laptop Linux Mint
  RAM 4 GB. Server hanya dengar di 127.0.0.1, bukan deploy publik.
- Bahasa UI: Indonesia kasual-teknis. Istilah game tetap Inggris
  (Relic, Light Cone, Trailblaze Level, Equilibrium, Eidolon).
- Tugas utama pengguna di halaman ini, urut prioritas:
  1. Masukkan UID, lihat profil dan daftar karakter showcase.
  2. Pindah-pindah karakter, bandingkan stat utama dengan cepat.
  3. Periksa Relic: main stat, substat, jumlah roll, bonus set.
  4. Tahu data ini segar atau cache lama, dan kapan boleh refresh.

## 2. Batasan keras (tidak boleh dilanggar alternatif mana pun)

Teknis:

- Frontend vanilla HTML/CSS/JavaScript. Tanpa framework, tanpa build
  step, tanpa Node, tanpa Tailwind. File: static/index.html,
  static/styles.css, static/app.js.
- Satu origin: halaman dan API di-serve FastAPI yang sama. Fetch memakai
  path relatif /api/check/{uid}. Tanpa CORS, tanpa API key di browser.
- CSP ketat: script-src 'self', style-src 'self',
  img-src 'self' https://raw.githubusercontent.com, connect-src 'self'.
  Artinya: tanpa Google Fonts, tanpa CDN, tanpa inline style, tanpa
  inline script. Font sistem saja.
- Anti-XSS mutlak: semua string dari API (nickname, signature/bio, nama
  karakter, nama Relic, deskripsi set) dirender lewat textContent.
  Dilarang innerHTML, outerHTML, insertAdjacentHTML, document.write.
  Contoh nyata: bio pemilik isinya </> dan harus tampil literal.
- URL gambar hanya boleh https://raw.githubusercontent.com/Mar-7th/StarRailRes/...
  Icon tidak dibundel di repo (lisensi AGPL-3.0, aset milik HoYoverse).
  Kalau icon gagal dimuat, tampilkan fallback monogram 1-2 huruf dengan
  ukuran kotak yang sama supaya layout tidak bergeser.
- Hanya gambar karakter aktif yang dimuat (potret, Light Cone, 6 Relic,
  avatar profil). Tab 8 karakter tidak memuat thumbnail, demi hemat
  request dan rapi di layar sempit. Alternatif boleh menantang ini
  asal alasannya kuat dan biayanya dihitung.

Aksesibilitas dan layout:

- Aman di lebar 320px sampai 360px: nol scroll horizontal halaman,
  header dan tombol tidak kepotong, target sentuh minimal 44px.
- Kontras WCAG AA: teks normal minimal 4.5:1, komponen non-teks
  minimal 3.0:1. Wajib dicek juga di state hover, bukan cuma normal.
  Ini aturan pribadi pemilik dari pengalaman landing page sebelumnya.
- Fokus keyboard harus terlihat jelas di semua elemen interaktif.
- Tab karakter mengikuti pola WAI-ARIA tablist: roving tabindex,
  ArrowLeft, ArrowRight, Home, End, aria-selected, aria-controls.
- Status cache memakai aria-live polite, error memakai role alert.
- Animasi loading mati saat prefers-reduced-motion: reduce.
- Label teks minimal 12px. Nama sangat panjang tidak boleh overflow:
  pakai min-width 0, ellipsis di tab, overflow-wrap anywhere di judul.

Selera visual pemilik:

- Dilarang: gradasi ungu-biru generik, glassmorphism blur di semua
  permukaan, glow box-shadow, emoji dekoratif, kartu fitur copy-paste,
  tampilan dashboard SaaS dark-mode yang bisa jadi produk apa saja.
- Diinginkan: identitas yang nyambung ke Honkai: Star Rail atau kereta
  Astral Express, permukaan datar, garis tegas, angka rapi rata kanan
  dengan tabular-nums, kepadatan sedang-padat karena ini tool data,
  bukan landing page.

## 3. Desain sekarang: "Express Manifest"

Konsep: manifest atau tiket keberangkatan kereta ruang angkasa.
Obsidian-navy solid, teks krem-kertas, aksen kuningan tiket, pemisah
garis putus-putus seperti sobekan tiket, nol blur, nol gradasi,
nol emoji, nol font eksternal.

### Token warna (sudah terverifikasi kontrasnya)

| Token | Hex | Peran | Kontras terverifikasi |
| --- | --- | --- | --- |
| --bg-canvas | #10141D | latar halaman | - |
| --bg-surface | #171D26 | kartu profil, tab, kartu detail | - |
| --bg-elevated | #1F2632 | hover tab/tombol/baris | - |
| --border | #2A3240 | hairline dan divider dashed | non-esensial |
| --border-control | #66738C | border input/select/tombol sekunder | 3.86 / 3.54 / 3.18 vs canvas/surface/elevated |
| --text-primary | #F4EEE5 | heading, nama, nilai stat | 15.97 / 14.68 / 13.18 |
| --text-muted | #A6B0BA | label, metadata, caption | 8.37 / 7.69 / 6.91 |
| --accent | #D4A64A | tombol Cek, garis tab aktif, aksen | 8.21 / 7.54 / 6.77 |
| --accent-ink | #10141D | teks di atas tombol aksen | 8.21 di atas #D4A64A |
| --accent-hover | #E5BA66 | hover tombol utama, outline fokus | 10.13 dengan ink, 9.31 vs surface |
| --status-ok | #73B08C | badge Live/Cache, latar #17261F | 6.71 vs surface, 6.24 di latarnya |
| --status-warn | #E5A64A | banner stale/cooldown, latar #2A2617 | 7.97 vs surface, 7.12 di latarnya |
| --status-error | #EE7373 | error, latar #2A171D | 5.91 vs surface, 5.31 vs elevated, 5.92 di latarnya |

Warna elemen karakter, hanya buat strip kiri 3px panel detail dan titik
8px di tab, bukan teks panjang. Semuanya di atas 4.6:1 vs surface:
Fire #D4664A, Ice #73B0D4, Lightning #A673D4, Wind #66BA9B,
Quantum #8C8CE5, Imaginary #E5D466, Physical #B0B0BA.

### Tipografi dan bentuk

- Font UI: system-ui, -apple-system, "Segoe UI", Roboto,
  "Liberation Sans", sans-serif.
- Font angka/UID/badge: ui-monospace, "Cascadia Mono", "Liberation Mono",
  "DejaVu Sans Mono", monospace, dengan font-variant-numeric tabular-nums.
- Skala: judul app 1.375rem, nama karakter 1.5rem desktop dan 1.25rem
  mobile, nilai stat 0.95rem, label kecil 0.78rem.
- Radius: kartu dan input 6px, tombol dan chip 4px, titik elemen 999px.
- Nol box-shadow kecuali garis bawah tab aktif (inset 3px aksen).
  Pemisahan permukaan lewat beda warna dan border 1px.
- Padding kartu 14px-16px, gap grid 10px-12px.

### Layout

- Desktop >= 960px, max-width 1120px di tengah:
  header (brand kiri, form kanan), strip profil, tab karakter,
  kartu detail dua kolom (kiri 300px: potret + identitas + Light Cone,
  kanan: grid stat 3 kolom + Relic Sets), grid Relic 3 kolom x 2 baris,
  drawer Skills, footer atribusi.
- Tablet 640px-959px: detail satu kolom, stat 3 kolom, Relic 2 kolom.
- Mobile < 640px, target keras 320px: padding 12px, form dua baris
  (UID full-width, lalu select bahasa + Cek + Refresh), tab strip
  scroll horizontal di dalam strip, stat 2 kolom, Relic 1 kolom.

Wireframe desktop ringkas:

```text
+-------------------------------------------------------------------+
| ASTRAL MANIFEST        [ UID 9 digit ] [EN v] [Cek] [Refresh]     |
| HSR Showcase                                                      |
+-------------------------------------------------------------------+
| (avatar) Nickname            TL 70 | Eq 6 | UID 800000000  [Cache]|
|          Bio: </>                                                 |
- - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
| [The Herta] [Firefly] [Ruan Mei] [ ... 8 tab ]                    |
+---------------------------+---------------------------------------+
| [96] The Herta            | STATS (grid 3 kolom, nilai rata kanan)|
|      5 star Lv 80 E0      | HP 3,114 | ATK 2,923 | DEF 1,103      |
|      Ice - Erudition      | SPD 129.032 | CRIT Rate 98.22% | ...  |
| [56] Light Cone Lv 80 S1  | RELIC SETS (details per set)          |
+---------------------------+---------------------------------------+
| RELICS (6): grid 3 x 2, tiap kartu slot, level, nama, main, sub   |
| > Skills & Traces (details)                                       |
+-------------------------------------------------------------------+
| Data: Mihomo API | Aset: StarRailRes (AGPL-3.0) | Non-afiliasi    |
+-------------------------------------------------------------------+
```

### Komponen dan state yang wajib ada

| State | Perilaku |
| --- | --- |
| Kosong (awal) | Panel onboarding: batas 8 showcase, toggle profil in-game, tanpa login/cookie. Refresh nonaktif. UID dan bahasa terakhir terisi dari localStorage, tapi tidak auto-fetch. |
| Loading | Skeleton seukuran kartu akhir, aria-busy, request lama dibatalkan AbortController. |
| Sukses live | Badge hijau "Live - Mihomo". |
| Cache segar | Badge "Cache - X dtk". |
| Cooldown refresh | Banner kuning + tombol Refresh nonaktif dengan hitung mundur 60 dikurangi umur cache. |
| Stale | Banner kuning: upstream gagal, menampilkan cache lama + sebabnya. |
| Error 404 | UID tidak ditemukan + tips cek 9 digit. |
| Error 429 | Rate limit + hitung mundur retry_after, tombol dikunci. |
| Error 503/offline | Bedakan Mihomo gangguan vs server lokal mati. |
| is_display mati | Banner cara menyalakan Show Character Details in-game. |
| Light Cone kosong | Kotak tetap tampil, border dashed, teks "Light Cone tidak dipasang". |
| Karakter 0 | Strip profil tetap tampil, panel menjelaskan showcase kosong. |
| Nama panjang | Ellipsis di tab + title penuh, wrap aman di detail. |
| Bio markup | Tampil literal lewat textContent. |

Interaksi yang sudah dikunci pemilik:

- UID dan bahasa tidak masuk URL query (cukup localStorage), supaya
  screenshot address bar tidak membocorkan UID.
- Ganti bahasa EN/ID langsung auto-fetch kalau sudah ada data.
- Enter di input UID submit form. Validasi klien tepat 9 digit angka,
  error inline terhubung aria-describedby.
- Relic Sets dan Skills memakai details/summary native.
- Deskripsi set digrupkan per nama: "Scholar Lost in Erudition (2pc, 4pc)".

## 4. Kontrak data yang dirender UI

GET /api/check/{uid}?lang=en|id&refresh=false mengembalikan JSON:

```json
{
  "player": {
    "uid": "800000000", "nickname": "Contoh", "level": 70,
    "world_level": 6, "signature": "</>", "is_display": true,
    "avatar_icon": "icon/avatar/1401.png",
    "avatar_icon_url": "https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/icon/avatar/1401.png"
  },
  "characters": [{
    "id": "1401", "name": "The Herta", "rarity": 5, "rank": 0,
    "level": 80, "promotion": 6, "path": "Erudition", "element": "Ice",
    "icon_url": "https://raw.githubusercontent.com/Mar-7th/StarRailRes/master/icon/character/1401.png",
    "light_cone": { "name": "...", "rarity": 5, "rank": 1, "level": 80, "icon_url": "..." },
    "stats": [{ "field": "spd", "name": "SPD", "value": 129.032, "percent": false, "display": "129.032" }],
    "relics": [{
      "name": "...", "level": 15, "slot": 1, "slot_name": "Head", "icon_url": "...",
      "main_affix": { "name": "HP", "value": 705.6, "display": "705" },
      "sub_affix": [{ "name": "CRIT Rate", "value": 0.1102, "display": "11.02%", "count": 4 }]
    }],
    "relic_sets": [{ "name": "Scholar Lost in Erudition", "num": 2, "desc": "..." }],
    "skills": [{ "name": "Did You Get It", "level": 6, "max_level": 10, "type_text": "Basic ATK" }]
  }],
  "meta": { "source": "cache", "cache_age_seconds": 12, "cooldown_active": false, "stale": false, "lang": "en" }
}
```

Catatan penting buat desainer:

- light_cone, main_affix, dan semua icon_url bisa null.
- stats[].display sudah diformat final oleh backend: ribuan koma,
  desimal titik, SPD tiga desimal, persen dua desimal, Energy
  Regeneration Rate sudah termasuk base 100% (bonus 24.44% tampil
  124.44%). UI wajib menampilkan display apa adanya, jangan hitung ulang.
- Jumlah stat tidak tetap, sekitar 9-13 baris tergantung karakter
  (ada stat elemen dan stat khusus seperti Elation DMG).
- Relic selalu urut slot 1-6: Head, Hands, Body, Feet, Planar Sphere,
  Link Rope. Substat punya count jumlah roll, tampilkan sebagai xN
  kalau lebih dari 1.
- relic_sets satu objek per tier aktif, grupkan per nama saat tampil.
- lang=id hanya sebagian: deskripsi set Bahasa Indonesia, nama
  karakter/Relic/Light Cone tetap Inggris. Desain jangan mengasumsikan
  semua teks jadi Bahasa Indonesia.
- Error berbentuk amplop: { "error": { "code": "...", "message": "...",
  "status": 429, "retry_after": 30 } }.

Ukuran gambar sekarang: avatar 56, potret 96 desktop/72 mobile,
Light Cone 56, Relic 44. Semua kotak 1:1, object-fit contain,
width/height eksplisit, loading lazy, decoding async,
referrerpolicy no-referrer.

## 5. Ruang bebas buat alternatif

Silakan tantang hal-hal ini, asal batasan bagian 2 tetap dipatuhi:

- Arah visual keseluruhan: mode terang ala boarding pass kertas,
  tema stasiun/observatorium, arsip perjalanan, atau identitas HSR
  lain yang lebih berkarakter dari Express Manifest sekarang.
- Susunan layout: sidebar karakter, panel detail tetap, tabel stat
  padat, kartu Relic horizontal, dan sebagainya.
- Cara membedakan elemen dan rarity selain strip dan titik warna.
- Visualisasi stat: bar relatif, penanda breakpoint SPD, highlight
  substat bernilai tinggi. Ingat data mentah tersedia di stats[].value,
  tapi display tetap sumber tampilan utama.
- Thumbnail di tab karakter, kalau biaya request dan ruang 320px
  dihitung jujur.
- Mikro-interaksi CSS murni yang ringan dan menghormati
  prefers-reduced-motion.

Yang tidak dicari: redesign yang butuh framework, font eksternal,
gambar latar besar, animasi berat, atau mengorbankan keterbacaan data
demi dekorasi. Ini tool buat membaca angka build dengan cepat.

## 6. Format jawaban yang diminta dari AI/desainer alternatif

1. Konsep dan identitas: nama arah, alasan nyambung ke HSR, bedanya
   dari Express Manifest sekarang.
2. Token warna lengkap (hex) + tabel rasio kontras hasil hitungan
   rumus WCAG buat teks utama, teks muted, aksen, status, dan state
   hover. Jangan klaim lolos AA tanpa angka.
3. Tipografi sistem, skala, radius, bayangan, kepadatan.
4. Wireframe teks desktop dan mobile 320px.
5. Perilaku semua state di tabel bagian 3.
6. Kalau menyertakan kode: hanya static/index.html, static/styles.css,
   static/app.js vanilla, tanpa innerHTML buat data API, dan tandai
   jujur apakah kode sudah dites di browser atau belum.
7. Daftar trade-off dan risiko, termasuk yang sengaja tidak dikerjakan.

Jawaban akan diaudit per klaim sebelum dieksekusi: hitungan kontras
dihitung ulang, kode dijalankan, layout dicek di 320px, dan payload
XSS di nickname/bio dites tampil literal.

## 7. Revisi v2 yang diterapkan (26 Desember 2026 malam)

Atas persetujuan pemilik, desain sekarang adalah hybrid gelap
"Astral Express Dossier": latar cosmic CSS murni (bintang, nebula,
planet bercincin di banner), banner profil berlatar character_preview
karakter aktif, roster avatar bulat berbingkai elemen, splash preview
di kiri panel detail, stat inti empat kartu plus penanda breakpoint
SPD, Relic Cavern 2x2 dan Planar 2x1 dengan pip roll, kedalaman kartu
dari gradasi permukaan dan bayangan lembut, hover terangkat halus.
Footer atribusi dihapus dari UI (tetap di README), badge cache tetap.
Alternatif terang Parlor Ledger dari Neon ditolak pemilik karena warna
terang kurang cocok; struktur Neon yang diambil hanya pemisahan stat
inti, Cavern/Planar, pip roll, dan karakter dipertahankan saat ganti
bahasa. Backend kini meneruskan preview_url dan portrait_url.

## 8. Revisi flow v3 (26 Desember 2026 malam)

Atas persetujuan pemilik setelah mockup: hero splash menjadi band
pembuka berisi nama, tag, dan Light Cone; konten dibagi zona
Ringkasan Build dan Relic dengan garis aksen warna elemen; stat inti
strip menyatu; set chip ringkas yang tetap bisa dibuka. Hover roster
tidak lagi mengangkat avatar: lingkaran diam, background di dalamnya
berubah gradasi warna elemen, gambar zoom halus di dalam lingkaran,
label ikut berwarna; karakter terpilih fill elemen menetap plus ring
kuningan. Di bawah 900px hero menjadi band atas dan konten full
width.

## 9. Kembali ke layout v2 + background kereta (26 Desember 2026 malam)

Pemilik menolak flow v3 dan meminta kembali ke layout v2. Yang
dipertahankan dari v3 hanya hover roster warna elemen tanpa animasi
naik. Background halaman sekarang gambar Astral Express pilihan
pemilik sebagai file lokal static/bg-train.jpg dengan overlay gelap,
dan file itu masuk .gitignore supaya tidak ikut repo publik. Badge
cache di banner profil dihapus atas permintaan pemilik; banner
cooldown dan stale tetap ada karena fungsional.

## 10. Keadaan final Trailblazer Dossier (26 Desember 2026 malam)

Nama produk final pilihan pemilik: Trailblazer Dossier. Welcome hero
dua kolom (headline, form UID, kartu contoh miring dengan tilt
mengikuti kursor di perangkat hover, gambar contoh di-preload),
klik brand kembali ke welcome, UI dua bahasa penuh EN/ID mengikuti
pilihan bahasa, routing /uid/{uid}?lang=en|id (bentuk /UID/ tetap
diterima dan dinormalisasi), back/forward browser jalan.

Panel detail: splash sticky dengan mask fade dan glow warna elemen,
panel semi transparan dengan fade tepi tipis ke background kereta
tanpa gradasi warna, kartu Light Cone/stat/Relic navy semi
transparan berblur 3px (keputusan pemilik, dikunci), meta karakter
tanpa kotak, Eidolon enam lingkaran ikon rank, stat berikon dengan
rincian base + bonus, pohon traces berikon yang bisa diketuk,
detail Light Cone dua kolom, jarak antar grup Relic 14px sama
dengan jarak antar section. Roster tidak sticky dan hover tanpa
zoom atau animasi naik (keputusan pemilik). Tablet 640-899px
mengikuti perilaku desktop. Audit anti-slop terakhir: bersih,
dengan tiga pengecualian sadar (blur kartu di beberapa tempat,
kicker uppercase identitas dossier, node traces kecil di bawah
44px). Sudah live 27 Des 2026 di hsr.iamdane.me lewat Cloudflare
Workers (folder worker/), atribusi halaman /about dua bahasa,
background kereta dan favicon Pom-Pom dipakai apa adanya atas
keputusan pemilik, WAF edge aktif (blokir cross-site API dan rate
limit 10 request per 10 detik per IP). Blur kartu dimatikan di
layar di bawah 640px karena artefak repaint scroll di HP.
