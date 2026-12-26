# Trailblazer Dossier

Live at https://hsr.iamdane.me, running on Cloudflare Workers with
Static Assets (code in `worker/`). The same repo also holds a local
CLI and a FastAPI web UI.

It checks the Honkai: Star Rail characters shown on a public profile
(showcase) from a UID. No login, no account cookies.

Profile data comes from the Mihomo community API. Only showcase
characters are readable, eight at most, not the full account roster.

## In-game setup

1. Put the characters you want to check on your in-game profile
   (Support and Starfaring Companions).
2. Turn on character details on the profile so Relics and stats are
   readable.
3. Build changes take time to sync to the community API, so results
   can lag a few minutes behind the game.

## CLI

Needs Python 3.10 or newer and the `requests` package.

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

Options:

- `--lang en` or `--lang id`: data language from Mihomo. Default `en`.
- `--skills`: show Skill and Trace levels.
- `--json`: structured JSON with numeric stats, icons, Relics, set
  bonuses, and skills.
- `--refresh`: skip the fresh cache. A 60 second cooldown still
  applies so the community API is not spammed.
- `--char NAME`: filter to one character by name substring, case
  insensitive.
- `--verbose`: full Relic Set effect descriptions. The default is one
  short line per set.

Number format: thousands use commas (`3,114`), decimals use points
(`129.032`), percents always show two decimals. Total Energy
Regeneration Rate includes the in-game 100% base, so a 24.44% bonus
shows as `124.44%`, while the raw `--json` value stays bonus-only.

## Local web UI

A local FastAPI server serves the web page and JSON API from the same
engine as the CLI. It listens on `127.0.0.1` only, with no CORS and no
API key in the browser.

```bash
source .venv/bin/activate
uvicorn server:app --host 127.0.0.1 --port 8000
```

Then open `http://127.0.0.1:8000`. The UI is bilingual EN/ID, with a
welcome hero, a tilting sample card, and click-the-brand to go back
to the welcome screen. Endpoints:

- `GET /` the web page.
- `GET /uid/{uid}?lang=en|id` the web page loading that UID at once.
  `/UID/{uid}` is accepted and normalized to lowercase. The URL
  language wins over the saved language.
- `GET /api/check/{uid}?lang=en&refresh=false&char=` the same JSON as
  the CLI `--json` output. `char` filters by name substring.
- `GET /health` server status.
- `GET /docs` interactive API docs, local mode only.

Optional environment variables:

- `HSR_CHECKER_ENV`: `local` (default) or `production`. Production
  requires an API key and turns `/docs` off. The web UI cannot use
  this mode because the browser must not hold an API key.
- `HSR_CHECKER_API_KEY`: optional key for non-browser callers, sent as
  the `X-API-Key` header.
- `HSR_CHECKER_RATE_LIMIT_MAX` and `HSR_CHECKER_RATE_LIMIT_WINDOW`:
  local request limit, default 30 per 60 seconds.
- `HSR_CHECKER_ALLOWED_HOSTS`: comma-separated allowed Host values.

## Cache and errors

- The local cache lives in `cache/` next to `checker.py`, split per
  UID and language, valid for 5 minutes. `HSR_CHECKER_CACHE_DIR`
  moves it.
- If Mihomo is down or rate limited and an old cache exists, the old
  cache is shown with a clear marker.
- Errors are kept apart: UID not found, rate limit, network or
  upstream failure, invalid data. Errors go to stderr, results to
  stdout. Exit code 2 for bad input, 1 for upstream errors, 0 for
  success.

## Tests

Tests run offline with mocks, no network requests:

```bash
pip install -r requirements-dev.txt
python3 -m unittest
node --test worker/test.mjs
```

## Limits

- Showcase characters only. Characters not on display are not
  readable.
- Not real-time. There is a local cache and a cache on the community
  API side.
- The community API can change or go down at any time. A known
  fallback is Enka.Network through a community wrapper, but it is not
  built in this project.

## Credits and disclaimer

- Profile data: Mihomo API (api.mihomo.me), a community service.
- Icon URLs point to the StarRailRes repo by Mar-7th, licensed
  AGPL-3.0. This project does not bundle assets from that repo.
- Honkai: Star Rail and all game assets belong to HoYoverse. This is
  a fan-made project, not affiliated with HoYoverse, and it only reads
  public data through a UID. Do not use it to enumerate UIDs or spam
  the community API.
