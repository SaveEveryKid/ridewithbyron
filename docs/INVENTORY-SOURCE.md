# Inventory source — investigation findings and integration design

Investigated 2026-11-11 by reading public pages only (robots.txt, sitemap, home, listing and unit pages).

## What the dealership site is

| Finding | Evidence |
|---|---|
| Platform is **DX1** (DNN / ASP.NET), hosted on Azure behind **Azure WAF** | `Powered by DX1`, `eprodpod22.dx1app.com`, `x-azure-ref` header |
| One DX1 organization, **four dealership records** | `dealershipPolarisXchangeList` in page config |
| `www.shoalsoutdoorsports.com` is the **Tuscumbia** site (`dealershipId 06fcbe5c-…`) | page config + titles ("Shoals Outdoor Sports - Tuscumbia") |
| The Florence store has **its own DX1 site**: `www.shoalsoutdoorsportsflorence.com` | linked from the main site; title "Shoals Outdoor Sports - Florence" |
| **Florence location identifier: `12a621fc-062f-42aa-ae9d-b00b0115f412`** | It is the Florence site's primary `dealershipId`, and it is embedded in the private photo path of units whose page says "Available at: Shoals Outdoor Sports - Florence" |
| Listing pages are rendered in the browser from an **Algolia** index (`prod_WebSellable`) | `Dx1ShowroomAlgolia` module |
| The Algolia key in the page is a **1-hour secured key minted for DX1's own widget** | decoded key has `validUntil`, pinned `facetFilters` |
| The main site's sitemap does **not** list Florence units | Florence unit GUIDs absent from `shoalsoutdoorsports.com/sitemap.xml` |
| The Florence site's sitemap lists ~800 unit pages, **mixing stocked units with manufacturer catalog pages** | catalog pages have no stock number / availability |
| robots.txt allows crawling (only wish-list/cart disallowed); named crawlers get `Crawl-Delay: 10` | both hosts |

### Location signals — what can and cannot be trusted

**Key subtlety:** the Florence site's own unit pages do *not* print a location line. The main site (`www.shoalsoutdoorsports.com`) does, for every unit in the organization, and serves any unit by its GUID path. So the sync **discovers** units from the Florence sitemap and **verifies** each one on the main site (`SOURCE_VERIFY_BASE_URL`). A page with no location line is quarantined, never assumed.

* ✅ `Available at: <span class="location">Shoals Outdoor Sports - Florence</span>` on each unit page — the dealership's own statement.
* ✅ The DealershipId embedded in the unit's private photo paths (`/products-private/prod/<org>/<DealershipId>/…`).
* ❌ URL slugs (`…-Florence-AL-<guid>` vs `…-Tuscumbia-AL-<guid>`): the **same unit** is served under either slug depending on which site you are on.
* ❌ Page titles: a Florence unit viewed on the main site is titled "…, Tuscumbia AL".
* ❌ Being listed in the Florence sitemap: it includes catalog models and can include other stores' units.

## The Florence gate (src/sync/parse.js → `classifyUnit`)

A unit is public only if **all** hold on its most recent successful check:

1. location name equals `Shoals Outdoor Sports - Florence` (exact, normalized);
2. every DealershipId seen in its photo paths equals the Florence id (stock photos carry none — allowed);
3. it has a stock number, title and manufacturer;
4. availability reads `In Stock`.

Anything else is `other_location`, `catalog`, `unavailable`, or — when evidence is missing or contradictory — `quarantined` (hidden, listed in the admin dashboard). The gate is re-run for every public unit on every sync.

## How the site gets inventory

### In use: the dealership site's own inventory search

`src/sync/search.js` — the same mechanism Torque CRM's Inventory screen uses. Each sync reads one dealer inventory page to get the site's search-only key (scoped to this dealer's unsold units, renewed hourly), then asks the site's inventory index for everything. About 5 requests return every unit, each with `DealershipName`.

* Every record passes the Florence gate above; anything else is excluded or quarantined.
* A unit that leaves the index is hidden on the next sync. Empty, partial or suspiciously small results are refused and nothing changes.
* If the dealer page answers with an anti-bot challenge, the sync retries once after a short pause, then stops and pauses scheduled runs for 45 minutes. It never tries to get around a challenge.
* **Not yet run against the live site.** Tested with a real sample record from Torque's repository. The first live run (Admin → Run sync now) is the real test: check counts, locations and prices.
* Unknown until that run: how rich the description/spec fields are, and whether the index contains manufacturer catalog entries (they would be quarantined for lacking a stock number).
* The key is public and read-only but is issued for the dealership's own website. Get the dealership's OK.

### Tried and retired: reading every unit page

Sitemap → one page per unit. It worked (real Florence units were verified this way on 2026-11-11) but needs hundreds of requests per sync, and the dealership's Azure WAF challenged it after ~160 requests and then almost immediately. It was removed in the Cloudflare port; the code is in git history.

Two things learned there still matter: the Florence site's own unit pages do not print a location line (the main site does), and URL slugs/titles disagree about location — which is why the gate uses only the record's dealership name and photo-path id.

### Available if ever issued: an authorized DX1 feed

Set `INVENTORY_FEED_URL` (and `INVENTORY_FEED_TOKEN`). `src/sync/feed.js` maps and gates feed records; its field mapping may need a small adjustment to the real export format. This remains the most durable option.

## Unit details: one page per unit, verified (December 2026 repair)

**What went wrong.** Specifications were read once per year/make/model and shared with every unit of
that model (`model_details`). The shared page carried one machine's stock number, color and model code,
and feature labels were matched against the manufacturer's brochure copy ("you and your crew",
"connect your trailer"). On 12 Dec 2026, 264 of 359 live units were showing a sibling's page.

**How it works now.**

* **Identity is the dealer's unit id (GUID).** `unit_details` holds one row per unit. A page is fetched
  from that unit's own address and kept only if the page itself names the same unit id, the same stock
  number, the same VIN/HIN (when both sides publish one) and the Florence store (`verifyPage`). Anything
  else is stored as a *conflict* with the reason, nothing from the page is kept or shown, and it appears
  under **Admin → Accuracy**.
* **Nothing is shared between units** — not specs, not seats, not descriptions. `model_details` is no
  longer read or written; it is left in place so the repair destroys nothing.
* **Identity rows never come from a spec table.** Stock number, VIN, color, model code, condition and
  type are shown from the unit's own record; those rows are dropped when a spec table is imported.
* **Labels need evidence** (`src/evidence.js`): the unit's configuration name, a row of its own verified
  spec table, or the dealer's statement about that unit. Brochure copy is never evidence, and anything
  "optional", "available", "ready", "compatible" or "sold separately" is rejected. Badges, the Features
  filter and its counts all call the same function. Seating filters are exact.
* **Prices.** The offer is the dealer's sale/listed price. When the dealer withholds it ("Get Price"),
  the site shows "Get Today's Price" and no number as an offer; MSRP appears only on the unit page,
  labeled as the manufacturer's list price. If a unit's own page says "Get Price" while the search record
  still carries a number, the price is withheld and the disagreement is listed in the Accuracy report.
* **Progressive, polite, repeatable.** `DETAILS_PER_RUN` pages (default 8) per 30-minute run, one at a
  time. Order: never read → the unit's record changed (price, photos…) → failed reads whose wait is over
  (2 h, 12 h, then every 3 days) → routine re-read after 14 days. A challenge pauses the job for 6 hours.
  Units stay listed and searchable while their page is pending. Bumping `DETAILS_VERSION` makes older
  rows unreadable at once and re-reads them over time; nothing is deleted.

## Which dealer site is the source

The Worker reads `SOURCE_BASE_URL` (default `https://www.shoalsoutdoorsportsflorence.com`); only the
dealership's two sites are accepted. `INVENTORY_FEED_URL`, when set, replaces the search entirely.
Verified 12 Dec 2026 from the Worker's settings and run log: no `SOURCE_BASE_URL`, no feed — search mode
on the Florence site, 359 records read, 359 passing the Florence gate.

The main site (`www.shoalsoutdoorsports.com`, Florence view) is the reference. **Admin → Accuracy →
Compare with the main dealer site now** reads it once (nothing is written) and compares the two sets by
unit id, stock number and price, with a reason for every difference. Switch `SOURCE_BASE_URL` only after
that comparison reports the same set. The saved search key is tied to the page it came from, so a key
from one site is never used against the other. Every record passes the Florence gate whichever site is
read; a hostname change alone changes nothing else.

## A read that is not complete changes nothing

Zero records, fewer records than the search says exist, a record with no unit id, one unit id carrying
two different machines, a sudden collapse of the Florence count, a challenge or an outage: the run fails,
no unit is changed, no unit is re-verified, and the "last verified" clock does not move. Sold and
transferred units are removed only by a complete read.

## Before production

* Get the dealership's written OK to display its inventory, photos (hot-linked from DX1's CDN) and name on RideWithByron.com.
* Get an authorized feed or a WAF allow-rule (above).
* Confirm the "no dealer fees" statement remains current (on 2026-11-11 both dealership sites published "no Doc Fees, Set-up Fees or Dealer Prep Charges"); it can be switched off in Admin → Content.
