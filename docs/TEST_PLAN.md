# Test plan

Run: `npm test` (88 tests, ~1 s) · `npm run typecheck` · `npm run replay -- --demo`

## Automated (packages/core/test)
| File | Covers |
|---|---|
| `geo-turns.test.ts` | distance/bearing/projection, polyline6 round trip, angle→turn type, **engine says "right" for an 8° kink ⇒ continue**, roundabout exit count, U-turn at 180°, keep-right fork with sign text |
| `announce.test.ts` | speed/mode thresholds, once-per-level, **never after passing**, no back-fill, **road distance not straight-line (curling road)**, close double turn combined, walking distances, 2nd/3rd counting, landmark cue, wording en/ta/hi |
| `decision.test.ts` | OSM tag → kind/level, `turn:lanes`, **flyover/underpass/surface split** (detected, flyover highlighted, others "don't take", labels, the exact sentence, ta/hi), underpass flip, geometry-only ⇒ lower confidence, plain T not a decision, untagged fork ⇒ low confidence by side, no route match ⇒ neutral cue, 5-way ⇒ mini diagram, card/zoom phases |
| `positioning.test.ts` | Kalman beats raw noise, 12 s tunnel dead-reckon < 25 m, smooth interpolation, **no jump to a parallel road**, **off-route ≤ 3 s**, no false alarm under 6 m noise, restrictions (`no_*`, `only_*`, `except`), one-way, recovery choice + wording |
| `replay.test.ts` | 5 Chennai-placed routes × 3 noise seeds: every prompt once, right distance, on right road; walking mode; **negative control** (verifier must catch dropped/late/duplicate prompts); off-route detected; GPX parsing |
| `traffic.test.ts` | **directions never mix**, staleness at 10 min ⇒ grey/"no live data", fresh-after-stale resets, provider override, labels by zoom, Current Road bar summaries, tap details both directions |

Fixtures: `packages/core/test/fixtures.ts` — Chennai coordinates, **synthesised geometry** (see its header). Replace with real extracts as you collect them.

## Manual / on-device (before release)
1. **Real drives.** Record GPX at each target junction (Gemini, Kathipara, Madhya Kailash, Anna Nagar Roundtana, GST Rd median U-turns, Pondy Bazaar). Save the Valhalla `/route` response for the same trip. `npm run replay -- --route r.json --trace d.gpx` must exit 0. Walk/cycle the same with `--mode`.
2. **Junction truth table.** For each stacked-road junction, record what is physically there (levels, lanes, signs) and compare with the card; log mismatches via *Report wrong guidance* → fix OSM.
3. **Restriction audit.** Route across known "No right turn" medians; confirm Valhalla avoids them; run `auditPath` on the way/node sequence from `trace_attributes`.
4. **Performance.** Re-route latency (<1 s), 60 fps while navigating with traffic overlay on, cold start (<3 s), memory over a 1 h drive.
5. **Accessibility.** Colour-blind simulation (deuteranopia/protanopia): traffic must be readable by pattern; voice-only run; text scaling 200 %.
6. **Voice.** Tamil/Hindi TTS voices present on target devices; pronunciation of street names (Latin names read by ta/hi voices is a known weak spot).
7. **Privacy.** Probe off by default; with it on, inspect network payloads — only `{wayId, seg, dir, speedKph}`.
8. **Smoke (done once, headless Edge):** page loads, traffic overlay draws both directions with patterns, demo junction card ≤ 25 % height.

## Known test limits
Fixtures are modelled, so passing tests prove the *logic*, not that OSM is tagged correctly at those places. Docker stack, Valhalla accuracy, and on-device GPS behaviour are unverified until step 1–4 are run.
