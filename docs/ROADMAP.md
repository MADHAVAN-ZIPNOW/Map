# Roadmap

Legend: ✅ done · 🟡 partly · ⬜ not started

## Phase 1 — MVP: data, tiles, routing, map ✅/🟡
- ✅ Docker Compose (Valhalla, Planetiler→Martin, Nominatim, traffic, gateway), region-configurable `.env`
- ✅ Data scripts (extract, fonts incl. Tamil/Devanagari, tiles, road index)
- ✅ MapLibre client, **fully custom style** (own colours/fonts; casing + shadow bridges, dashed tunnels, flyover labels, dark mode, day/night auto)
- 🟡 **Run the full stack once on your machine** and fix whatever the images need (not executed here)

## Phase 2 — Routing & turn accuracy ✅/🟡
- ✅ Route parse, geometry-checked turn types, close double turns, ordinals, landmarks, 3-stage prompts, en/ta/hi, replay tool
- ✅ Kalman, dead reckoning, route tracker, off-route ≤3 s, missed-turn recovery chooser
- 🟡 Wire `chooseRecovery` to real candidate generation (call Valhalla with `date_time`/`exclude_locations`, price each option)
- 🟡 Intersection data for ordinals/"ignore side roads": feed `annotateOrdinals` from `trace_attributes` (`edge.begin_node.intersecting_edges`)
- ⬜ Meili map matching for free driving + level disambiguation

## Phase 3 — Decision-point guidance (core problem)
- ✅ Detector, labels, lanes, confidence, card, Junction Zoom, report button (stored locally)
- ⬜ **Guidance service**: from the OSM extract build a junction table (nodes where ≥2 forward ways split within 50 m, with way tags), expose `GET /junctions/ahead?route=…`; route way-ids from `trace_attributes`
- ✅ Server sink for "Report wrong guidance" (Neon `guidance_reports`, `status` column for triage) · ⬜ review UI → fix in OSM (see DATA_GAPS)
- ⬜ Highlight turn path / dim wrong side roads on the map layer (data is in `Step.turnPath`)

## Phase 4 — Traffic
- ✅ Per-direction store, staleness, overlay, labels, Current Road bar, tap details, opt-in probes, provider hook
- ⬜ Historical typical speeds by weekday×hour (aggregate nightly, feed `defaultFreeFlow` + ETA); `depart_at/arrive_by` through Valhalla time-dependent costing
- ⬜ Push traffic into ETA (Valhalla live-traffic tiles via `valhalla_add_predicted_traffic`/`traffic.tar`)
- ⬜ Real provider adapter(s) behind `PROVIDER_URL`

## Phase 5 — Transit & places
- ⬜ GTFS importer (Valhalla `build_transit`, feeds in `data/valhalla/transit_feeds`), GTFS-RT overlay; boarding stop/line/stops count/transfers/walking legs UI
- ⬜ POIs (fuel, EV, hospitals, ATMs, food, parking) as a vector layer + search filter; Home/Work saved places

## Phase 6 — Mobile & offline
- ⬜ React Native (MapLibre RN) or Flutter app reusing `packages/core`; fused location, background nav, native TTS (ta-IN/hi-IN)
- ⬜ Offline: MBTiles region download + on-device Valhalla tiles; offline geocoder
- ⬜ Share live trip/ETA (signed, expiring link), multi-stop & drag-to-reroute UI, route comparison across modes

## Performance targets & how they're checked
Re-route < 1 s (measure `route in N ms` in console; Valhalla local graph), 60 fps (marker uses rAF; overlay refresh throttled), cold start < 3 s (bundle 238 kB gz; tiles lazy). To be measured on real devices in Phase 6.
