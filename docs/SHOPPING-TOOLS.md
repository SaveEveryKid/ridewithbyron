# Shopping and fleet tools

Everything here reads the same Florence catalog as the rest of the site. Nothing is generated, a
withheld price is never treated as a number, and a feature or seat count appears only when the
dealership's listing for that unit establishes it.

| Tool | Address | Needs setup? |
| --- | --- | --- |
| Find My Ride | `/find-my-ride` | No |
| Compare (2–3 units) | `/compare` | No |
| Saved units (this browser only) | `/saved` | No |
| Video walkaround request | button on each unit page | No |
| Payment estimator | each unit page | No |
| Trade-in evaluation | `/trade-in` | Photos need an R2 bucket (below) |
| Price-drop alerts | each priced unit page | Needs Torque connected (below) |
| Fleet request | `/fleet` | No |
| Fleet proposal (printable) | Admin → Proposals | No |
| Buyer guides | `/guides` | No |

All requests are leads to Byron through the existing pipeline (stored first, then Torque). New
`inquiry.type` values: `walkaround`, `matches`, `trade`, `fleet`, `alert`. The details are in
`inquiry.message` as one summary line, so Torque needs no change.

## Off until configured

**Trade-in photos.** Create a private R2 bucket and bind it as `TRADE_PHOTOS` (see the commented
line in `wrangler.jsonc`). Until then the form has no upload field and tells the buyer Byron will ask
for photos by text. Photos are stored under random names, never served publicly, and open only from
Admin → Leads for a signed-in admin. Up to 4 photos, 8 MB each, JPG/PNG/WEBP/HEIC.

**Price-drop alerts.** Shown only when `TORQUE_WEBHOOK_URL` is set, because that is the delivery
path: when a watched unit's published price falls, the site sends Byron a "PRICE DROP" lead through
Torque (which texts him) and he texts the buyer. The site itself does not send texts to customers.
One alert per unit and phone; the buyer must tick the box; every alert has a stop link
(`/alerts/stop?t=…`, confirm button) and closes itself when the unit sells.

## What is deliberately not there

- No interest rate is suggested in the payment estimator; the buyer types their own. It is labeled
  an estimate and not an offer of credit.
- Buyer guides contain no manufacturer figures typed in by hand. Numbers come live from the
  dealership's listing for a stock number in Florence; anything the listing doesn't state shows as
  "Not confirmed here". They have not been checked against the manufacturer's site.
- Testimonials and delivery photos appear only if approved ones are saved in Admin → Content.
- A fleet proposal uses only the prices Byron types in as confirmed. Published prices are shown to
  him for reference and never copied in; an unconfirmed line prints "To be confirmed" and the
  proposal says its total is incomplete. Proposals are not stored — the page address is the draft.
