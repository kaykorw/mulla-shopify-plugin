# Mulla for Shopify

<!-- x-release-please-start-version -->

> This guide applies to `mulla-shopify` **0.1.0**, Shopify API **2026-10** and the Mulla API **v1**.

<!-- x-release-please-end -->

**Mulla Payment** is a public Shopify app that lets stores in Rwanda take payments through [Mulla](https://mulla.app): **MTN Mobile Money** and **Airtel Money** today, more Mulla payment methods as they launch.

It is built on Shopify's React Router app template (Polaris, Prisma, Shopify CLI) and the official `@mulla/nodejs` SDK (a packed copy is in `vendor/`; see [About the Mulla SDK dependency](#about-the-mulla-sdk-dependency)).

## How it works

Shopify only shows third-party gateways inside checkout for approved **Payments Partners**. Until Mulla is approved, this app (Phase 1) works with no approval at all:

```text
Customer places an order with the manual method "Mulla Payment" (any name containing "Mulla")
  → order status: Payment pending
Thank-you page / Order status page → "Pay with Mulla" block (checkout UI extension)
  → https://<store>/apps/mulla/pay/<order>?c=<confirmation number>   (app proxy, signed by Shopify)
App loads the order through the Admin API, checks it, creates a Mulla checkout session
  → customer picks MTN or Airtel, enters their number and approves on their phone
Mulla webhook (or the fallback poller) → order marked paid, tagged mulla-paid, note with the reference
```

What the app guarantees:

- **The amount comes from Shopify**, never from the link. The app reads `totalOutstandingSet` and rounds it to whole RWF.
- **Only the buyer can pay or see an order.** Pay links need the order's confirmation number, which Shopify shows only to the buyer. The app proxy signature proves which shop the request is for.
- **Nothing is marked paid by mistake.** Before it calls `orderMarkAsPaid`, the app checks:
  - the order isn't cancelled;
  - it is still unpaid;
  - the payment covers everything still owed.

  If any check fails, the order is tagged `mulla-review` and a note explains what to do.
- **Retries are safe.**
  - Each attempt has a deterministic idempotency key, so double clicks can't create two charges.
  - Webhooks and polls can arrive twice or out of order.
  - If Shopify fails partway through an order update, the update is finished later.
- **Test and live stay separate.**
  - Each mode has its own key and its own webhook secret.
  - A test-key event can never settle a live payment.
  - Test payments are tagged `mulla-test`.
- **Secrets are encrypted at rest** with AES-256-GCM. Keys are never sent back to the browser.

Phase 2, a native checkout option through a Shopify Payments App, starts once Mulla is approved as a Payments Partner. See [docs/phase-2-payments-app.md](docs/phase-2-payments-app.md).

## Requirements

- Node.js 22.12+
- A [Shopify Partner](https://partners.shopify.com) account and a development store
- [Shopify CLI](https://shopify.dev/docs/apps/tools/cli) 3.x
- A Mulla account with test (`sk_test_…`) and live (`sk_live_…`) secret keys

### About the Mulla SDK dependency

The app uses features of `@mulla/nodejs` that aren't on npm yet: the `{ api_key, app_info }` client options, which are on the SDK's `dev` branch, while npm has 0.1.2. A packed copy is committed in `vendor/`, so `npm install` works anywhere (CI, Docker, a fresh clone) without the SDK repo next to it.

To update it after changing the SDK (needs `../mulla-node` with no uncommitted changes):

```bash
npm run sdk:vendor        # builds the SDK, packs vendor/mulla-nodejs-<commit>.tgz, updates package.json
npm install
```

Once a release with these features is on npm, switch to `"@mulla/nodejs": "^<version>"` and delete `vendor/`.

## Run it locally

```bash
npm install
cp .env.example .env              # then set APP_ENCRYPTION_KEY and CRON_SECRET
npx prisma migrate deploy
shopify app config link           # pick or create the app in your Partner account
shopify app dev                   # tunnels, installs on your dev store, builds the extension
```

In the app, open **Settings** and paste a test key with the CHARGES and WEBHOOKS scopes. The app checks the key and registers its webhook with Mulla automatically. Then follow the setup checklist on the app's home page: each step checks itself. The same steps for merchants are in [docs/merchant-setup.md](docs/merchant-setup.md).

The server checks pending payments every minute by itself, so payments settle even without a webhook. To run a check right away:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<your-tunnel>/api/cron/poll
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | `shopify app dev` |
| `npm test` | Unit tests (builds `prisma/test.sqlite` from the migrations) |
| `npm run typecheck` | App and extension types |
| `npm run lint` | ESLint |
| `npm run build` | Production build |
| `npm run deploy` | `shopify app deploy`: pushes the app config and extension to Shopify |
| `npm run sdk:vendor` | Repacks the Mulla SDK from `../mulla-node` into `vendor/` |

## License

MIT
