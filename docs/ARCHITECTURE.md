# Architecture

```
                        ┌────────────────────────── Client (web now, RN/Flutter later) ──────────────────────────┐
 GPS+sensors 1 Hz ─────▶│ PositionFilter (Kalman, dead reckoning) ─▶ RouteTracker (map-match along route)         │
                        │        │ interpolated marker @60fps              │ along-route distance, offset, offRoute│
                        │        ▼                                         ▼                                       │
                        │   MapLibre GL  ◀── Junction Zoom ◀── DecisionGuidance ◀── Announcer (3 prompts, i18n)   │
                        │   custom style     junctionCamera     analyseJunction     voice (speechSynthesis/TTS)    │
                        │   traffic overlay, Current Road bar, tap-a-road, HUD, junction card                      │
                        └────────┬───────────────┬───────────────┬────────────────┬───────────────────────────────┘
                                 │ /tiles        │ /valhalla     │ /geocode       │ /traffic
                        ┌────────▼───────────────▼───────────────▼────────────────▼───────┐
                        │              API gateway (nginx :8080, CORS)                     │
                        └────────┬───────────────┬───────────────┬────────────────┬───────┘
                          Martin (:3000)   Valhalla (:8002)   Nominatim      traffic service
                          MBTiles+glyphs   route · Meili ·     (:8080)        per way·segment·direction
                                │          trace_attributes · geocode         TrafficStore (10-min staleness)
                                │          multimodal                        probes in (opt-in, anonymous)
                       Planetiler (OpenMapTiles)        ▲                     optional 3rd-party provider
                                ▲                       │                     historical profile (Phase 4b)
                                └──────── OSM extract (Geofabrik, ODbL) ──────┘
```

## Data flows

**Routing.** Client → `/valhalla/route` (costing auto/motorcycle/pedestrian/bicycle/multimodal, `alternates`, avoid options as `use_tolls/use_highways/use_ferry`, `maneuver_penalty` for *Prefer simpler turns*). `parseValhalla` decodes polyline6, **measures the real angle at every manoeuvre from the shape** (30 m either side) and overrides the engine's turn type when they disagree (so a 8° kink labelled "turn right" becomes silent "continue"). Valhalla itself enforces OSM turn restrictions and one-ways; `auditPath` re-checks any path we construct.

**Positioning (target: no lag).** Fix (1 Hz+) → Kalman (position + Doppler velocity, outlier gating) → `RouteTracker` searches only a window *ahead* of the last match, with heading as tie-breaker, so parallel roads and flyovers crossing above the road cannot hijack the match → along-route metres. Off-route needs ~3 samples (≈2–3 s) of "far from line, or moving away from it with a different heading". The marker is drawn from `filter.predict(now)` every animation frame (interpolation + dead reckoning during GPS loss, capped at 120 s).
*Not yet done:* Valhalla Meili (`/trace_attributes`) for free-driving (no active route) matching and for level (flyover vs road below) disambiguation; local cached graph for sub-second re-route on device.

**Guidance timing.** Distances are *along the road* (never straight-line). Car prompts ≈ 1 km/500 m (≈40 s) → 200 m → 50 m, scaled by speed and clamped; walking 150/60/20 m; cycling 300/100/30 m. Only the next actionable step may speak; levels already passed are never back-filled; a step is dead once `distAlong − along ≤ 0`. Two manoeuvres < 200 m apart become one prompt ("then immediately …") and the second only gets a final prompt.

**Decision points.** `analyseJunction(junction, routeHint)`:
1. forward, enterable branches within ±80° of the approach;
2. decision point if ≥2 leave within 50 m of each other **and** (levels differ or angle ≤ 40°); `many_roads` (≥5) triggers the mini junction diagram;
3. route branch chosen by **OSM way id** (from Valhalla `trace_attributes` `edge.way_id`) — the only reliable way to separate stacked roads; geometry is a fallback and is flagged *ambiguous* when levels are stacked;
4. kind/level from `bridge|tunnel|layer|level|covered|highway`; lanes from `turn:lanes` of the approach way; sign cue from `destination|destination:ref|ref`;
5. confidence high/medium/low from how the branch was identified and whether level tags exist; low → neutral wording ("(best guess)"), never fake certainty.
UI: card ≤ 25 vh, swipe to dismiss, shows from 1 km; **Junction Zoom** from 400 m (`junctionCamera`: +1.6 zoom, +25° pitch) and restored when `distance < 0`.

**Traffic (per segment AND direction).** Key = `wayId:segment:dir` (`fwd`/`bwd` = OSM node order). Probes carry no identity; direction comes from vehicle heading vs way bearing. Store keeps a recency-weighted speed; a fresher provider reading overrides probe data; **older than 10 min ⇒ grey "no live data"** (history is never silently substituted). `/traffic/overlay` returns *every* road in view, each direction as its own line (MapLibre `line-offset`, ±side by driving side), colour **and** pattern (solid / dashed / dotted) so it is colour-blind safe. Labels (zoom ≥ 15 name; ≥ 16.5 name · type · lanes · ▶ speed | ◀ speed · limit) are built server-side from the same store.

## Privacy
Opt-in (off by default). Probe payload = `{wayId, seg, dir, speedKph}` — no device id, no session id, no timestamps, no trace. Server stores only aggregates in RAM, expires after 20 min, and shows probe-only values only when `MIN_PROBES` readings agree (k-anonymity). "Delete my data" wipes the device; nothing server-side is linkable to a person, so there is nothing to delete there.

## Alternatives
Routing: OSRM (fast, no Meili/multimodal/rich maneuvers) or GraphHopper (good, map matching via a separate module). To swap, replace `parseValhalla` with a parser producing `Route` — everything else consumes `Route`.
