# Chennai swap / charging data: sources, legality, gaps

Researched 2026-12-07. Labels: **[V]** verified from the cited page, **[U]** unverified, **[A]** assumed.

## 1. Answer first

**Is there a legal source for live Indofast battery availability in Chennai? No (none found).**

- Indofast's public locator (https://map.indofastenergy.com/) lists "Swap Points" searchable by area, city or pincode, but shows no battery counts. [V]
- indofastenergy.com shows no public API, developer page or data programme. It has a "Partner with Us" button for Individual, Fleet and Franchise partners only. [V]
- Live availability is only inside the Indofast Rider / Swap EASI apps. Reading it would mean scraping or reverse-engineering a private app, which this project will not do.
- **How to get it legally:** ask Indofast for a data/API partnership (email in section 5). Their only published address is info@indofastenergy.com, phone 080-65642757, WhatsApp 1800 309 5090. [V: indofastenergy.com/contactus]
- Until then Dhisai shows "Availability unknown", the source, and a "Check in Indofast app" link. It never estimates numbers.

## 2. Source comparison

| Source | URL | Static / live | Includes Indofast? | Access | Licence / terms | Cost | Rate limits | Chennai coverage |
|---|---|---|---|---|---|---|---|---|
| Indofast station locator | https://map.indofastenergy.com/ | Static list, no counts [V] | Yes (their own) | Web page (we use a published snapshot, 29 pins incl. 6 labelled "Reported") | No licence text found; T&C pages not readable by me [U]. Ask before redistributing | Free | n/a | 23 official in our snapshot |
| Indofast Rider app | https://play.google.com/store/apps/details?id=com.indofast.rider | Live inside the app [U] | Yes | Private app | Private. **Do not scrape** | n/a | n/a | n/a |
| TNEV portal (TNGECL) | https://tnev.tn.gov.in/ev-chargers/find-charger | Map of chargers; availability claim [U] | Not shown in what I could read [U] | Web map | Unknown; no API/open-data page found [U] | Free | Unknown | Statewide chargers; Chennai plan 19 stations [V: S&P via search] |
| Open Charge Map | https://openchargemap.org/develop | Mostly static, some status | Unlikely [A] | REST API, key required [V: community post] | CC BY 4.0, visible attribution required [V: /about/terms] | Free | Not published [U] (one directory says 100/min, unconfirmed) | Community-mapped, India coverage unknown [U] |
| OpenStreetMap (Overpass) | https://overpass-api.de | Static, community | No Chennai Indofast pins found [V in earlier check] | Overpass API | ODbL 1.0, attribution | Free | Fair-use; mirrors often down | Sparse (1 EV charger found earlier) |
| BEE EV Yatra | https://evyatra.beeindia.gov.in | App shows slot availability [V: PIB] | Unknown | Operators push data in; **no public API/download found** [U] | Unknown | Free | n/a | National |
| Google Places API | https://developers.google.com/maps/documentation/places | Static + some EV status | Some | API | Paid, **no storage/caching beyond terms**, conflicts with this project's free-only rule | Paid | Quota | Good |
| TNGECL / Southern Railway | https://www.dtnext.in/news/chennai/sr-introduces-battery-swapping-facilities-for-evs-at-suburban-stations | News only (7 May 2026) [V] | Not named ("authorised charge point operators") [V] | Article | n/a | Free | n/a | 21 stations; only 12 named |
| Sun Mobility | https://sunmobility.com | Unknown | No | n/a | n/a | n/a | n/a | Heavy-vehicle swapping shown at a Chennai event; no fixed stations found [V via search] |
| Battery Smart / Bounce Infinity | n/a | Not found | No | n/a | n/a | n/a | n/a | No Chennai data found [U] |

The TNEV portal refused my connection (`ECONNREFUSED`, likely blocks non-Indian traffic), so its contents and terms remain **unverified**. Check it in a browser from India. Customer care listed by a search result: ev.charging[at]tnebnet[dot]org, +91 8925872398 [V via search snippet].

## 3. Publication dates / outdated flags
- Southern Railway article: 7 May 2026. Network counts (21 vs 13 vs 28 stations) conflict across outlets. Treat as unreliable.
- Indofast station counts vary by article (1,484 / 1,900 / 2,050+ / 2,200). Our 23 Chennai points are a snapshot dated 2026-12-07. Re-run the fetch script to refresh.

## 4. What is built (this repo)
- `services/data/fetch-stations.ts`: fetch + merge Indofast snapshot, OSM, and Open Charge Map (only if `OCM_API_KEY` is set), 50 m de-dup, 24 h cache, retries. Output: `apps/web/public/data/stations-chennai.geojson` (normalized schema, `batteries_ready` always `null`).
- `apps/web/src/availability.ts`: `getAvailability(stationId)`, a `noneProvider` ("Availability unknown") and an `officialProvider` placeholder for a future approved feed. Popup shows availability, "Last updated", source link, and a "Check in Indofast app" button.
- Map UI: clusters/colour-by-availability are **not yet built** (see gaps).

Run: `npx tsx services/data/fetch-stations.ts`

## 5. Draft emails (send from your own account)

**To: info@indofastenergy.com**
Subject: Request for official station-data access: Dhisai Chennai map app

Dear Indofast Energy team,

I am building Dhisai, a free, open-source navigation app for Chennai that helps two-wheeler riders find battery-swap points. We currently show your public station list from map.indofastenergy.com and send riders to the Indofast app to check availability.

Could you tell us whether Indofast offers an official API or data partnership providing (1) station locations and hours and (2) the number of charged batteries ready per station? We would show "Last updated" times, credit Indofast on every station, and link riders to your app. Expected traffic is modest (a few thousand map views a month, cached on our side to keep requests low).

We will not collect rider data and are happy to follow any terms you set. If a feed is not possible, please tell us if you object to us listing your public station locations with attribution.

Thank you for your time.
Regards,
[Your name], [Your role], Dhisai · [contact]

**To: TNEV / TNGECL** (address to confirm; use ev.charging@tnebnet.org if the portal lists no data-access contact)
Subject: Request for open data / API access: public charging and swap stations in Chennai

Dear Sir/Madam,

I am developing Dhisai, a free, open-source map app for Chennai. The TNEV portal mentions real-time information on nearby public charging and swapping stations. Is there an official API, open-data download or data-sharing policy we may use for a non-commercial Chennai map?

We would need station locations, operator, connector/swap type, and availability if available. We would credit TNEV/TNGECL on every record, show the data's last-updated time, and cache requests. Expected traffic is a few thousand views a month.

Please let us know the process and any terms.

Thank you.
Regards,
[Your name], Dhisai · [contact]

## 6. Gaps and next steps
1. Send both emails. Without an official feed, live counts stay "unknown" by design.
2. Open tnev.tn.gov.in from an Indian connection and check whether it lists swap stations or has a data page.
3. Get a free Open Charge Map key (openchargemap.org) into `.env` as `OCM_API_KEY`, then re-run the fetch script. Show OCM attribution on the page when its data is used.
4. Map UI features not yet built: marker clustering, colour by operator/availability, filters, and a standalone merged-dataset layer. The map still reads `indofast-chennai.json`; switching it to `stations-chennai.geojson` is a small follow-up.
5. About 9 of the 21 railway-station swap points are unnamed in public sources. Add them via the in-app "Add battery-swap station here" or a verified list.
6. Do not use Google Places for this: paid, with caching limits.
