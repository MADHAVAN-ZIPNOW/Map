# Dhisai (திசை) — free, open-source navigation that fixes complex junctions

"Dhisai" is a **placeholder name** (Tamil for *direction*). Rename in one place: `APP_NAME` in `apps/web/src/style.ts`.

The problem it targets: Google Maps leaves you guessing at a flyover / underpass / surface-road split, lags after you cross a street, and sometimes announces the wrong side road. Dhisai ships a **decision-point engine**, **turn-accurate guidance** and **per-direction live road traffic** as tested, open code.

## Status (read this first)

| Area | State |
|---|---|
| Decision-point detector, lane guidance, branch labels, confidence, voice text (en/ta/hi) | **Built + tested** (`packages/core`) |
| Turn types, geometry-vs-engine check, 3-stage speed-scaled prompts, close double turns, "2nd left", landmarks | **Built + tested** |
| Kalman filter, dead reckoning, route-tracker (map matching along route), off-route in ≤3 s | **Built + tested** |
| Turn-restriction / one-way audit, missed-turn recovery | **Built + tested** (engine-side; Valhalla enforces restrictions itself) |
| Replay tool (GPX/JSON → verifies every prompt) | **Built** (`npm run replay`) |
| Live road traffic per segment **and direction**, grey after 10 min, labels, Current Road bar, tap-for-details | **Built + tested** (core + `services/traffic` + web UI) |
| Web client (MapLibre, custom style, route, HUD, junction card, Junction Zoom demo, settings, About/ODbL) | **Built**, smoke-tested in headless Edge |
| Docker stack: Valhalla, Planetiler→Martin tiles, Nominatim, traffic, nginx gateway | **Written, `docker compose config` validates. NOT yet run end-to-end** (needs the multi-GB OSM download + graph build on your machine) |
| Mobile app (React Native / Flutter), fused sensors | **Not started** (Phase 6) |
| Transit (GTFS/GTFS-RT), offline regions, share-live-trip, POI layer, historical speeds | **Not started** (see `docs/ROADMAP.md`) |
| Live decision-point data feed (junction tags from the OSM extract → guidance service) | **Not started** (Phase 3). The detector works on any junction you hand it; the web demo uses a modelled junction |

Test fixtures are **placed at real Chennai junction coordinates but their geometry is synthesised**, not surveyed. See `docs/DATA_GAPS.md`.

## Quick start

### A. See it now, no Docker, no downloads (traffic UI + junction card demo)
```powershell
npm install
$env:DEMO="1"; $env:PORT="8080"; npx tsx services/traffic/src/server.ts   # terminal 1: simulated traffic on sample roads
npm run web                                                                # terminal 2 -> http://localhost:5200
```
Click a road → both directions. Press **Junction demo** (right-hand buttons) → guidance card, Junction Zoom and voice for a modelled flyover/underpass/surface junction (Esc to stop). Base-map tiles stay blank until you build them (B); the traffic overlay draws the roads itself.

### B. Full stack
```powershell
copy .env.example .env                     # pick region (default: South India extract, clipped to Tamil Nadu)
powershell -ExecutionPolicy Bypass -File infra/scripts/setup-data.ps1
docker compose up -d --build               # valhalla, martin, traffic, gateway on :8080
docker compose --profile geocoding up -d nominatim   # optional, hours on first import
npm run web
```
Valhalla builds its graph on first start (watch `docker logs -f dhisai-valhalla`). Gateway routes: `/valhalla/*`, `/tiles/*`, `/geocode/*`, `/traffic/*`.

### Wrong-guidance reports (Neon Postgres)
Put `DATABASE_URL=postgresql://…` in `.env` (gitignored; `docker compose` passes it to the traffic service). On start the service creates `guidance_reports` (id, created_at, lng, lat, junction_id, shown, saw, status). The app's **Report wrong guidance** button posts to `POST /traffic/report` and keeps a local copy. Reports carry no user id or IP; 10/min per client limit. Without `DATABASE_URL` the endpoint returns 503 and reports stay on the device. Run locally with `node --env-file=.env --import tsx services/traffic/src/server.ts` (a plain `source .env` breaks on the `&` in the URL).

### Tests, replay
```powershell
npm test                         # 88 tests
npm run typecheck
npm run replay -- --demo         # synthetic Chennai drive, prints every prompt and verifies it
npm run replay -- --route route.json --trace drive.gpx --mode auto --lang ta
```

## Layout
```
packages/core      guidance engines (pure TS, no deps): geo, turns, announcer, decision, lanes, kalman, tracker, traffic, replay…
apps/web           MapLibre client (custom style, HUD, junction card, traffic overlay, settings)
services/traffic   per-segment per-direction traffic store, probes, overlay, current-road bar
infra/             gateway (nginx), martin config, data scripts
docs/              ARCHITECTURE, ROADMAP, TEST_PLAN, DATA_GAPS, DECISIONS
```

## Licences & data
Code: yours to choose (MIT suggested). Map data © OpenStreetMap contributors, **ODbL 1.0** — attribution is always on screen and in About; publishing a modified OSM database requires share-alike. No openstreetmap.org tile servers are used. Satellite option uses EOX Sentinel-2 cloudless (CC BY-NC-SA, non-commercial; swap for your own imagery for commercial use).
