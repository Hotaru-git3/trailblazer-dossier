# Trailblazer Dossier

Live di https://hsr.iamdane.me (Cloudflare Workers + Static Assets,
kode di folder `worker/`). Versi lokalnya CLI + web UI FastAPI di
repo yang sama.

Tool buat mengecek karakter Honkai: Star Rail yang dipajang di
profil (showcase) lewat UID publik. Tanpa login, tanpa cookie akun.

Data diambil dari API komunitas Mihomo. Yang terbaca hanya karakter
showcase, maksimal 8, bukan seluruh roster akun.

## Persiapan di dalam game

1. Pasang karakter yang mau dicek di profil in-game (Support dan
   Starfaring Companions).
2. Aktifkan tampilan detail karakter di profil, supaya Relic dan stat
   ikut terbaca.
3. Perubahan build butuh waktu buat tersinkron ke API komunitas, jadi
   hasil bisa telat beberapa menit dari kondisi in-game.

## Cara pakai

Butuh Python 3.10 ke atas dan paket `requests`.

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

python3 checker.py 800000000
python3 checker.py 800000000 --lang id
python3 checker.py 800000000 --skills
python3 checker.py 800000000 --json
python3 checker.py 800000000 --refresh
python3 checker.py 800000000 --char "firefly"
python3 checker.py 800000000 --verbose
```

Opsi:

- `--lang en` atau `--lang id`: bahasa data dari Mihomo. Default `en`.
- `--skills`: tampilkan level Skill dan Trace.
- `--json`: output JSON terstruktur dengan stat numerik, icon, Relic,
  set bonus, dan skill. Cocok buat diolah script lain atau frontend nanti.
- `--refresh`: abaikan cache segar. Tetap kena cooldown 60 detik supaya
  tidak spam API komunitas.
- `--char NAMA`: filter satu karakter berdasarkan potongan nama, tidak
  peka huruf besar.
- `--verbose`: tampilkan deskripsi efek Relic Sets lengkap. Default-nya
  ringkas, satu baris per set.

Catatan format angka: ribuan pakai koma (`3,114`), desimal pakai titik
(`129.032`), persen selalu dua desimal. Energy Regeneration Rate total
ditampilkan termasuk base 100% in-game, jadi bonus 24.44% tampil
`124.44%`, sedangkan nilai mentah di `--json` tetap bonusnya saja.

## Web UI lokal (Tahap 2)

Server FastAPI lokal menyajikan halaman web dan API JSON dari mesin yang
sama dengan CLI. Hanya dengar di `127.0.0.1`, tanpa CORS dan tanpa API
key di browser.

```bash
source .venv/bin/activate
uvicorn server:app --host 127.0.0.1 --port 8000
```

Lalu buka `http://127.0.0.1:8000`. Nama web UI-nya Trailblazer
Dossier: welcome hero dengan tilt kartu contoh, UI dua bahasa
EN/ID penuh, klik brand kembali ke welcome. Endpoint:

- `GET /` halaman web (welcome hero).
- `GET /uid/{uid}?lang=en|id` halaman web yang langsung memuat UID
  itu; bentuk `/UID/{uid}` diterima dan dinormalisasi ke huruf
  kecil. Bahasa di URL menang atas bahasa tersimpan.
- `GET /api/check/{uid}?lang=en&refresh=false&char=` JSON yang sama
  persis dengan output `--json` CLI. Parameter `char` opsional buat
  filter karakter berdasarkan potongan nama.
- `GET /health` status server.
- `GET /docs` dokumentasi API interaktif (hanya mode lokal).

Environment variable opsional:

- `HSR_CHECKER_ENV`: `local` (default) atau `production`. Mode
  production mewajibkan API key dan mematikan `/docs`; web UI tidak
  bisa memakai mode ini karena browser tidak boleh memegang API key.
- `HSR_CHECKER_API_KEY`: kunci opsional buat pemanggil script non-browser
  lewat header `X-API-Key`.
- `HSR_CHECKER_RATE_LIMIT_MAX` dan `HSR_CHECKER_RATE_LIMIT_WINDOW`:
  batas request lokal, default 30 per 60 detik.
- `HSR_CHECKER_ALLOWED_HOSTS`: daftar Host yang diizinkan, dipisah koma.

## Perilaku cache dan error

- Cache lokal disimpan di folder `cache/` di sebelah `checker.py`,
  terpisah per UID dan bahasa, berlaku 5 menit. Lokasinya bisa diganti
  lewat environment variable `HSR_CHECKER_CACHE_DIR`.
- Kalau Mihomo lagi down atau rate limit dan cache lama masih ada,
  cache lama ditampilkan dengan penanda jelas.
- Error dibedakan: UID tidak ditemukan, rate limit, maintenance atau
  jaringan, dan data tidak valid. Pesan error masuk ke stderr, hasil
  masuk ke stdout. Exit code 2 buat input salah, 1 buat error upstream,
  0 buat sukses.

## Tes

Tes jalan offline pakai mock, tanpa request jaringan:

```bash
pip install -r requirements-dev.txt
python3 -m unittest
```

## Batasan

- Hanya karakter showcase. Karakter yang tidak dipajang tidak terbaca.
- Bukan data real-time. Ada cache lokal dan cache di sisi API komunitas.
- API komunitas bisa berubah atau mati sewaktu-waktu. Jalur cadangan
  yang dikenal adalah Enka.Network dengan wrapper komunitas, tapi itu
  belum dibangun di proyek ini.

## Atribusi dan disclaimer

- Data profil: Mihomo API (api.mihomo.me), layanan komunitas.
- URL icon mengarah ke repo StarRailRes oleh Mar-7th, yang berlisensi
  AGPL-3.0. Proyek ini tidak membundel aset dari repo tersebut.
- Honkai: Star Rail dan seluruh aset gamenya adalah milik HoYoverse.
  Proyek ini fan-made, tidak berafiliasi dengan HoYoverse, dan hanya
  membaca data publik lewat UID. Jangan pakai buat enumerate UID atau
  spam API komunitas.
