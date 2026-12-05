# Pebble: setup and go-live

Pebble is the assistant in the bottom-right corner of coreguard.in. Visitors verify their mobile number by SMS (Firebase), then ask questions. Claude answers from the site's own content. Every verified visitor, callback request and conversation lands in a Google Sheet, and callbacks and conversations are emailed to info@coreguard.in.

Pebble stays hidden until step 1 is done, so this branch can merge before setup is finished without anything appearing on the site.

## What's where
| File | What it does |
|---|---|
| `public/pebble/pebble.js` | The widget: mascot, phone + OTP, chat, callback, WhatsApp hand-off |
| `public/pebble/pebble-config.js` | Firebase web config (public values) |
| `worker/index.js` | Cloudflare Worker: `/api/pebble/session`, `/chat`, `/lead`; serves the site as before for everything else |
| `worker/kb.js` | Pebble's knowledge, generated from the pages + company profile |
| `scripts/build-kb.mjs` | Rebuilds `worker/kb.js`. Run `node scripts/build-kb.mjs` after changing page content |
| `docs/pebble-leads.gs` | Google Apps Script: sheet rows + emails |
| `wrangler.jsonc` | Adds the Worker in front of `public/` for `/api/*` only |

## 1. Firebase (phone OTP), about 15 minutes
1. console.firebase.google.com: **Add project** "coreguard-pebble" (Analytics off).
2. **Build > Authentication > Get started > Sign-in method > Phone > Enable**.
3. **Authentication > Settings > Authorized domains**: add `coreguard.in` and `www.coreguard.in` (and your `*.workers.dev` preview host to test).
4. **Project settings > General > Your apps > Web (</>)**: register "coreguard.in". Copy `apiKey`, `authDomain`, `projectId`, `appId` into `public/pebble/pebble-config.js`.
5. Put the same `projectId` into `FIREBASE_PROJECT_ID` in `wrangler.jsonc`.
6. SMS beyond Firebase's small free daily allowance needs the **Blaze** (pay-as-you-go) plan. Set a budget alert in Google Cloud Billing.
7. Optional, to test without sending SMS: Authentication > Sign-in method > Phone > **Phone numbers for testing**, e.g. `+91 9999999999` with code `123456`.

## 2. Google Sheet + email, about 10 minutes
Follow the steps at the top of `docs/pebble-leads.gs`. You end up with a web-app URL and a token.

## 3. Cloudflare Worker secrets
Cloudflare dashboard > Workers & Pages > **coreguard-site** > Settings > Variables and secrets, add as **Secret**:
- `ANTHROPIC_API_KEY`: from console.anthropic.com (set a monthly spend limit there)
- `SESSION_SECRET`: any long random string
- `LEADS_WEBHOOK_URL`: the Apps Script web-app URL
- `LEADS_WEBHOOK_TOKEN`: the token from the script

Recommended: Workers & Pages > KV > **Create namespace** "pebble". Put its ID in `wrangler.jsonc` (uncomment `kv_namespaces`). This caps questions per visitor (40 per visit, 80 per number per day) and emails only the first conversation summary per visit.

## 4. Privacy notice (before go-live)
The current notice says enquiries go only through WhatsApp. Add a section along these lines, and have it reviewed:

> **Pebble, our website assistant.** If you chat with Pebble, we collect your name, your mobile number (verified by a one-time SMS code sent through Google Firebase) and the questions you ask. Your questions are processed by Anthropic's Claude to generate answers. We use these details only to answer you and to respond to your enquiry, and keep them in our enquiry records (Google Workspace) under the same retention period as other enquiries. Ask us at info@coreguard.in to see or delete them.

## 5. Go live
Merge the `pebble-assistant` branch into `main` and push. Cloudflare deploys as it does today. Test once on the live site with your own number.

## Costs to expect
- Claude answers (Haiku, with the site knowledge cached): small per conversation; check usage in the Anthropic console after the first week.
- Firebase SMS: billed per verification on the Blaze plan.
- Cloudflare Workers, KV, Google Sheets, Apps Script email: free tiers cover this volume (Apps Script email: 100 per day on a regular Gmail account).
