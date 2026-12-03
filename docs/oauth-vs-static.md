# Static token vs OAuth: LeadFit and ScoutNearby

Two HubSpot apps on the 2026 developer platform, built by the same developer, on opposite sides of
the auth choice:

- **LeadFit** (this repository): private distribution, static token, logic in HubSpot serverless
  functions. Built for the CRM Customization 201 bootcamp.
- **ScoutNearby**: a company-record card that suggests real nearby businesses as lead ideas.
  Marketplace distribution, OAuth, logic in the UI extension plus a small Cloudflare Worker
  backend. Not yet submitted to the Marketplace.

Facts about platform limits below come from the HubSpot developer docs (December 2026); facts
about the two apps come from building and testing them.

## Side by side

| | LeadFit (static) | ScoutNearby (OAuth) |
|---|---|---|
| `app-hsmeta.json` | `"distribution": "private"`, `"auth": { "type": "static" }` | `"distribution": "marketplace"`, `"auth": { "type": "oauth", "redirectUrls": [...] }` |
| Token | One access token per install, shown on the app's **Distribution** tab, injected into functions as `PRIVATE_APP_ACCESS_TOKEN`. Recommended rotation: every 6 months. | Per-account access and refresh tokens, obtained through the OAuth code exchange at install. Access tokens expire and are refreshed by the backend. |
| Where installable | One standard account at a time, plus up to 10 developer test accounts. | Up to 25 accounts before listing, unlimited after a Marketplace listing (a privately distributed OAuth app: up to 10 allowlisted accounts). |
| Server-side code | HubSpot serverless functions (private and public endpoints). No server of our own. | OAuth apps cannot use HubSpot serverless functions, so it needs its own backend: a Cloudflare Worker for the code exchange, token storage and API calls. |
| Customer requirement | Installing an app with functions needs **Enterprise** in the customer's account; public endpoints need Content Hub Enterprise. | None beyond the scopes. This is why ScoutNearby keeps its logic out of HubSpot functions: requiring Enterprise would rule out its free tier. |
| Secrets and settings | `hs secret add`, per account; same code everywhere. | Stored by the backend per portal (Cloudflare KV, encrypted at rest with AES-GCM). |
| Request verification | Webhooks to the public function: v3 signature with the app's client secret. | Every card-to-Worker request: the same v3 signature, and the portal ID is read from the signed query string, never from the body, so one portal cannot act on another's data. |
| Uninstall | Uninstall in the account; nothing to clean up outside HubSpot. | HubSpot has no uninstall webhook. The Worker treats `invalid_grant` / `BAD_REFRESH_TOKEN` on refresh as an uninstall and deletes that portal's tokens and keys. |
| Scope changes | Adding a scope: upload, then `install-app` upgrades the install. Removing a scope: only after uninstall and install (both tested). | Not exercised yet. |
| Good for | One company's own portal, internal tools, labs, fast iteration. | Software sold to many HubSpot customers. |

## What the static token made easy in LeadFit

- No OAuth flow, no token storage, no refresh logic: the functions read
  `PRIVATE_APP_ACCESS_TOKEN` and call the CRM API.
- No hosting: card actions, the deal creation and the webhook receiver all run inside HubSpot.
- Two environments are two uploads of the same code with different config profiles and secrets.

## What it cost

- Every account needs Enterprise. Fine for test accounts, a real barrier for small remodelers.
- One standard account per app install, so it cannot be offered to many companies.
- The token is a long-lived credential with every scope the app has. Super admins and users with
  a developer seat can reveal it on the Distribution tab, and it must be rotated by hand.

## Migrating LeadFit from private to unlisted or Marketplace

On the 2026 developer platform an app's auth type and distribution **cannot be changed after the
project's first upload**. There is no in-place migration from a private static app to an OAuth app:
it means creating a new app and moving the code. For LeadFit that would be:

1. **New project and app** with `"auth": { "type": "oauth" }`, `"distribution": "marketplace"`
   (unlisted until a listing is published) and `redirectUrls` pointing at our backend.
2. **A backend of our own** for the OAuth code exchange, per-portal token storage and refresh, and
   uninstall cleanup. ScoutNearby's Worker is that design, already built.
3. **Move the three functions to the backend.** `leadfit-core.js`, `geo.js`, `census.js` and the
   webhook batch logic are plain Node and move unchanged. `hubspot.js` changes from the static token
   to the portal's OAuth access token.
4. **Settings per customer.** Office ZIP and radius can no longer be `hs secret add` values set by
   us. They need a settings page in the app and storage in the backend, keyed by portal ID.
5. **Webhooks.** The subscription file stays, the target URL points at the backend, and the
   signature check stays the same. One target URL serves every installed portal, so the backend
   reads the portal ID from each event.
6. **Card.** `hubspot.serverless(...)` calls become `hubspot.fetch(...)` calls to the backend,
   whose URL goes into `permittedUrls.fetch`. Each request is verified with the v3 signature.
7. **Marketplace requirements** before a listing: the listing itself, the Acceptable Use Policy,
   support and privacy information, and the Marketplace review.

HubSpot's own quickstart guidance says the same: Marketplace apps need OAuth and a hosted server
for the login flow, which is a large extra commitment compared with the app itself, and changing
direction later means creating a new app.
