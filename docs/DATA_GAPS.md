# Known data gaps and how to close them

Guidance is only as good as OpenStreetMap. Dhisai degrades honestly (lower confidence, neutral wording) instead of guessing.

| Gap | Symptom in the app | Fix in OSM |
|---|---|---|
| Flyover/bridge not tagged `bridge=yes` + `layer=1` | Branch shows as "Surface road"; stacked roads look identical; confidence drops | Tag the elevated way `bridge=yes`, `layer=1` (`bridge=viaduct` for long ones), name/`ref` it |
| Underpass/tunnel missing `tunnel=yes` + `layer=-1` (or `tunnel=building_passage`, `covered=yes`) | Underpass not offered as a branch label | Add tags; use `layer=-1` |
| Surface road beneath a flyover missing `layer=0`/untagged is fine, but wrongly tagged `layer=1` | Two "upper" roads | Remove incorrect `layer` |
| No `turn:lanes` / `lanes` | No lane arrows (card simply omits them) | Add `lanes=N`, `turn:lanes=left|through|through;right` (leftmost first) on the *approach* way; use `:forward/:backward` on two-way roads |
| No `destination` / `destination:ref` on ramps and flyovers | No "follow signs to X" cue | Add `destination=Guindy;Airport`, `destination:ref=NH 48` to the way or the `highway=motorway_link` |
| Ways not split at the diverging point / missing junction node | Branch starts reported late, `originOffsetM` wrong, fork not detected | Split ways at the real gore point; connect/disconnect correctly (flyover must **not** share a node with the road below) |
| Missing turn restrictions | Route uses a turn that is banned on the ground | Add `type=restriction` relations (`no_right_turn`, `no_u_turn`, `only_straight_on`…) with `from`/`via`/`to` |
| Wrong `oneway` / missing median U-turn openings | Illegal or impossible U-turn suggested | Fix `oneway=yes/-1`; map median gaps as ways so U-turns are routable |
| `maxspeed` missing | Free-flow guessed from road class (`defaultFreeFlow`) → traffic colours less accurate; limit not shown | Add `maxspeed=50` (India: unit-less km/h) |
| `name` missing/only in one script | Unnamed road in labels and prompts | Add `name`, `name:ta`, `name:hi` — voice uses `name` |
| Traffic signals / landmarks missing | No "at the traffic signal / petrol bunk" cue | Tag `highway=traffic_signals` on the node, `amenity=fuel` + name |

## Test fixtures are not survey data
`packages/core/test/fixtures.ts` and `apps/web/src/demo.ts` place junctions at real Chennai coordinates (Gemini Circle, Kathipara, Anna Nagar Roundtana, GST Road, Pondy Bazaar, Madhya Kailash) but **synthesise the geometry and tags** to test logic. Before trusting a junction in production, inspect it in OSM (JOSM / iD) and compare with the real road.

## Workflow to improve a junction
1. Collect: *Report wrong guidance* exports (`dhisai-reports.json`: location, what the card said, what the driver saw).
2. Verify on the ground or with Mapillary/aerial imagery; open the spot in iD or JOSM.
3. Edit tags as above; add a comment/changeset source (`source=survey`).
4. Wait for the next extract (Geofabrik daily) → re-run `setup-data` → Valhalla rebuild.
5. Add a fixture for the junction (real geometry via `osmium export`) and a test, so it never regresses.

## ODbL reminder
If you publish a *modified* OSM-derived database (e.g. your own enriched junction table), share it under ODbL (share-alike) and keep "© OpenStreetMap contributors". Produced maps/guidance shown to users need attribution only.
