# LeadFit

A HubSpot contact card for home remodelers. It answers one question before a sales rep books a
design consultation: is this lead inside our service area, and does the neighborhood suggest a
budget that fits the project?

LeadFit rates the lead from two things the lead already gave us: the ZIP code and the project
type. It measures the distance from the office, looks up the US Census figures for the lead's ZIP
area, writes a rating with its evidence to the contact record and lets the rep book a
"Design consultation" deal from the same card. New contacts are rated automatically through
webhooks, so the rating is there before anyone opens the record.

> Lab app built for the HubSpot Academy **CRM Customization 201 Bootcamp for Developers**
> (Fall 2026). It runs only on developer test accounts with made-up contacts. The budget
> thresholds are assumptions, not market data.

## Screenshots

| Rating | Card |
|---|---|
| Strong fit | ![Strong fit](docs/images/strong-fit.png) |
| Check budget | ![Check budget](docs/images/check-budget.png) |
| Out of area | ![Out of area](docs/images/out-of-area.png) |
| No data | ![No data](docs/images/no-data.png) |
| Consultation booked | ![Deal booked](docs/images/deal-booked.png) |

## How the rating works

The rules live in one pure module, [`leadfit/functions-src/lib/leadfit-core.js`](leadfit/functions-src/lib/leadfit-core.js),
with no network access, so the card path and the webhook path rate a lead in exactly the same way.
The first matching rule wins:

| Order | Condition | Rating | Reason code |
|---|---|---|---|
| 1 | Country is set and is not the US | No data | `unsupported_country` |
| 2 | ZIP missing or not 5 digits (ZIP+4 is trimmed) | No data | `missing_zip` |
| 3 | Office or lead ZIP could not be geocoded | No data | `geocode_failed` |
| 4 | Distance is greater than the service radius | Out of area | `outside_service_area` |
| 5 | Project type missing | No data | `missing_project_type` |
| 6 | No Census figures for the ZIP area (PO boxes, for example) | No data | `area_data_unavailable` |
| 7 | Area median home value below the project's threshold | Check budget | `area_value_below_threshold` |
| 8 | Otherwise | Strong fit | `fits` |

Budget thresholds (minimum median home value in the lead's ZIP area, USD). These are assumptions
to validate with real remodelers:

| Project type | Threshold |
|---|---|
| Bathroom | $250,000 |
| Kitchen | $300,000 |
| Basement | $300,000 |
| Addition | $400,000 |
| Whole-home | $450,000 |

Next to the rating, the card shows a note when the area's median year built is before 1978: the
house may fall under the EPA Renovation, Repair and Painting (lead-safe) rule, so the rep should
check the house's own year. The note describes the area, never a specific house.

**Data sources**

- ZIP to coordinates: [Zippopotam](https://api.zippopotam.us) (ZIP centroid), with
  [Open-Meteo geocoding](https://open-meteo.com/en/docs/geocoding-api) as a fallback (city
  centroid; the card says so when it is used).
- Area figures: US Census American Community Survey 5-year estimates, 2023 vintage, by ZIP Code
  Tabulation Area: median home value (`B25077_001E`) and median year built (`B25035_001E`).
  Top-coded values are shown as "$2M or more" and "1939 or earlier".

## Architecture

```text
Contact record                                   HubSpot (one test account)
┌─────────────────────────┐   hubspot.serverless  ┌──────────────────────────────┐
│ LeadFit card (React)    │ ─────────────────────▶│ get_lead_fit                 │──┐
│  check, recheck, pick   │                       │ create_consultation_deal     │  │
│  project type, book     │◀── refresh props ─────└──────────────────────────────┘  │
└─────────────────────────┘                                                         │
                                                                                    ▼
Contact created / ZIP, country    POST, signed v3   ┌──────────────────────────────┐ leadfit-core
or project type changed ─────────────────────────▶ │ webhook_receiver (public      │ geo, census
                                                    │ endpoint leadfit/webhook)    │ hubspot API
                                                    └──────────────────────────────┘
Errors from any function ─────────────────────────▶ Sentry (errors only)
```

| Part | File | Job |
|---|---|---|
| Card | [`leadfit/src/app/cards/LeadFitCard.tsx`](leadfit/src/app/cards/LeadFitCard.tsx) | Shows the stored rating without external calls; "Check fit" / "Recheck"; picks the project type; books the consultation; links to an existing consultation deal. |
| `get_lead_fit` | [`functions-src/get-lead-fit.js`](leadfit/functions-src/get-lead-fit.js) | Private function. Rates one contact and writes the seven `leadfit_*` result properties. |
| `create_consultation_deal` | [`functions-src/create-consultation-deal.js`](leadfit/functions-src/create-consultation-deal.js) | Private function. Creates the deal in the default pipeline, associated to the contact. |
| `webhook_receiver` | [`functions-src/webhook-receiver.js`](leadfit/functions-src/webhook-receiver.js) | Public endpoint. Verifies the signature, then rates every contact in the delivery. |
| Webhooks | [`src/app/webhooks/webhooks-hsmeta.json`](leadfit/src/app/webhooks/webhooks-hsmeta.json) | Contact creation, and changes to `zip`, `country` and `leadfit_project_type`. |
| Telemetry | [`functions-src/lib/telemetry.js`](leadfit/functions-src/lib/telemetry.js) | Sends unexpected errors to Sentry. |

**The webhook receiver, step by step:**

1. Verifies the `X-HubSpot-Signature-v3` header: HMAC-SHA256 of method, URL, body and timestamp
   with the app's client secret, at most 5 minutes old, compared in constant time. Anything else
   gets `401` and is not processed. The signed URL comes from a secret, because inside a HubSpot
   function the `Host` header is an internal gateway host.
2. Keeps only contact events that can change the rating and removes duplicate IDs. Our own writes
   only touch result properties, which are not subscribed, so there is no loop.
3. Reads all contacts in one batch call, so it always rates the current values.
4. Geocodes every ZIP once, in parallel, and asks the Census once for the whole delivery.
5. Writes all results in one batch call and answers `200`. On an unexpected error it answers `500`
   and HubSpot retries. The write is idempotent, so retries and duplicate deliveries are harmless
   and no event store is needed.

**Why the functions are bundled.** HubSpot ships each function as a single file and does not ship
sibling modules. Function code lives in `leadfit/functions-src/` and
[`scripts/build-functions.mjs`](leadfit/scripts/build-functions.mjs) bundles it with esbuild into
`leadfit/src/app/functions/`. Never edit the generated files.

**Why Sentry without the SDK.** `@sentry/node` bundles to about 3 MB per function, and the
functions are 9 to 30 KB. One error is one HTTPS POST of a Sentry envelope. Only unexpected errors
and setup problems are sent, tagged with environment, function and step. No contact data is sent,
and secret values are scrubbed from messages and stack traces.

## Settings

Functions cannot read config profile variables at runtime, so company settings are secrets, set
per account with `hs secret add <NAME> --account <account>`:

| Secret | Used by | QA | Prod |
|---|---|---|---|
| `OFFICE_ZIP` | rating | 80206 (Denver) | 60614 (Chicago) |
| `SERVICE_RADIUS_MILES` | rating | 30 | 25 |
| `LEADFIT_ENV` | telemetry tag | `qa` | `prod` |
| `CENSUS_API_KEY` | Census lookup | free key from [api.census.gov](https://api.census.gov/data/key_signup.html) | same |
| `HUBSPOT_CLIENT_SECRET` | webhook signature | the app's client secret (app → **Auth** tab) | that account's app |
| `WEBHOOK_TARGET_URL` | webhook signature | same value as the profile variable below | same |
| `SENTRY_DSN` | telemetry | Sentry project DSN | same |

Config profiles ([`hsprofile.qa.json`](leadfit/src/hsprofile.qa.json),
[`hsprofile.prod.json`](leadfit/src/hsprofile.prod.json)) set the target account and two
variables used in the `*-hsmeta.json` files: `APP_NAME_SUFFIX` (the QA app is called
"LeadFit (QA)") and `WEBHOOK_TARGET_URL` (each account's own default domain, for example
`https://<hubId>.hs-sites-eu1.com/hs/serverless/leadfit/webhook`).

The same code runs on both accounts. Only the secrets and the profile differ: the QA office is in
Denver and the Prod office in Chicago, so the same Denver lead is a strong fit in QA and out of
area in Prod.

## Scopes

Every scope is used. The two schema scopes are only needed by the property setup script:

| Scope | Used for |
|---|---|
| `crm.objects.contacts.read` | Webhook batch read; seed script |
| `crm.objects.contacts.write` | Writing the rating (single and batch); seed script |
| `crm.objects.deals.read` | Card: finding an existing consultation deal |
| `crm.objects.deals.write` | Booking the consultation deal |
| `crm.schemas.contacts.read` | Setup script: checking the property group and properties |
| `crm.schemas.contacts.write` | Setup script: creating and updating the eight properties |

A stricter setup would remove the two schema scopes after the properties exist. It was kept here
on purpose: removing a scope only takes effect after uninstalling and reinstalling the app, and the
setup script has to run again whenever a property definition changes.

## Requirements and limits

- **Enterprise.** Installing an app with serverless functions needs an Enterprise subscription,
  and public endpoints need Content Hub Enterprise. Developer test accounts can be given Enterprise
  tiers at no cost, which is how this project runs.
- **One standard account per static app.** A static-token app installs in one standard account at
  a time (plus up to 10 developer test accounts). Each account here gets its own project upload.
- **US only.** The Census data covers the US. Other countries get "No data".
- **Free data sources.** Zippopotam has no SLA and timed out a few times in testing; the
  Open-Meteo fallback then gives city-level precision.
- **Webhook timing.** HubSpot expects an answer within 5 seconds. Measured deliveries took 0.6 to
  2.6 seconds inside the function. A slow geocoder could push a large batch over the limit; the
  retry would then write the same result again.
- **Double rating.** Picking the project type in the card also fires a webhook, so that contact
  is rated twice with the same result.

A version for real remodeling companies would be a different app: OAuth, Marketplace or private
OAuth distribution and its own backend, because OAuth apps cannot use HubSpot serverless
functions. See [docs/oauth-vs-static.md](docs/oauth-vs-static.md).

## Setup

All commands run from `leadfit/`. Every `hs` command names its account explicitly (`-p qa`,
`-p prod` or `--account <name>`), so nothing lands in the CLI's default account by accident.

1. Create a developer test account with Sales Hub Enterprise and Content Hub Enterprise, and
   authenticate it in the CLI (`hs account auth`).
2. Set `accountId` and `WEBHOOK_TARGET_URL` in `src/hsprofile.<profile>.json`.
3. Add the secrets from the table above. Every secret listed in a function's `secretKeys` must
   exist before the first upload, or the build fails validation.
4. Build and upload, then install:

   ```shell
   npm install
   npm run check                 # unit tests + esbuild bundles
   hs project upload -p qa
   hs project install-app -p qa --force --json
   ```

5. Create the contact properties and the test contacts with the app's access token (app →
   **Distribution** tab → Show), set only in the current terminal as `LEADFIT_ACCESS_TOKEN`. Both
   scripts refuse to run when the token belongs to a different account than `--portal`:

   ```shell
   node scripts/setup-properties.js --portal <hubId>
   node scripts/seed-contacts.js --portal <hubId> --set qa
   ```

6. Add the LeadFit card to the contact record view.

## Tests

```shell
npm test
```

37 tests with `node:test` and no network: the rating rules, ZIP and Census normalization, property
mapping, the webhook batch flow (deduplication, one Census request, idempotent replays, no loop on
our own writes), the signature check against HubSpot's published examples, and telemetry
(envelope format, secret scrubbing, never throwing).

## Tech

HubSpot developer platform 2026.09 · private app with static auth · UI extensions 1.2 (React,
TypeScript) · serverless functions on Node.js 24 · esbuild · Sentry · US Census ACS.
