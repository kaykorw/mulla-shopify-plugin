# Mulla Payment for Shopify

<!-- x-release-please-start-version -->

> This guide applies to `mulla-shopify` **0.2.0**, Shopify API **2026-10** and the Mulla API **v1**.

<!-- x-release-please-end -->

**Mulla Payment** is a public Shopify app that lets stores in Rwanda take payments through [Mulla](https://mulla.app). Customers can pay with **MTN Mobile Money** and **Airtel Money** today, and with more Mulla payment methods as they launch. Paid orders are marked paid in Shopify automatically.

It's built on Shopify's React Router app template (Polaris web components, Prisma, Shopify CLI) and the official `@mulla/nodejs` SDK.

| You are… | Read |
| --- | --- |
| A merchant setting up the app | [docs/merchant-setup.md](docs/merchant-setup.md) |
| DevOps deploying the server | [docs/deployment.md](docs/deployment.md) |
| Preparing the App Store listing | [docs/app-store.md](docs/app-store.md) |
| A developer working on the app | This README |

## Contents

- [Mulla Payment for Shopify](#mulla-payment-for-shopify)
  - [Contents](#contents)
  - [How it works](#how-it-works)
  - [What the app guarantees](#what-the-app-guarantees)
  - [Requirements](#requirements)
  - [Run it locally](#run-it-locally)
  - [Configuration](#configuration)
  - [Checks and tests](#checks-and-tests)
  - [Deploy](#deploy)
  - [The Mulla SDK dependency](#the-mulla-sdk-dependency)
  - [Scripts](#scripts)
  - [Troubleshooting](#troubleshooting)
  - [License](#license)

## How it works

Shopify shows a third-party gateway inside checkout only for approved **Payments Partners**. Until Mulla is approved, this app (Phase 1) works without any approval: the customer orders with a manual payment method, then pays straight after on Mulla's hosted checkout.

```text
1. Customer orders with the manual method "Mulla Payment" (any name containing "Mulla")
     → Shopify order: Payment pending
2. Thank-you page / Order status page → "Pay with Mulla" button (checkout UI extension)
     → https://<store>/apps/mulla/pay/<order>?c=<confirmation number>   (app proxy, signed by Shopify)
3. App reads the order from the Admin API, checks it, creates a Mulla checkout session
     → customer picks MTN or Airtel, enters their number, approves on their phone
4. Mulla returns the customer to the pay link (?r=done or ?r=cancel), which shows the result
5. Mulla webhook (or the built-in poller) → order marked paid, tagged mulla-paid, note with the reference
```

The app is a small bridge between Shopify and the Mulla backend. It holds no money, only each store's settings and a record linking each Shopify order to its Mulla charge. One server serves every store that installs the app.

Phase 2, a native checkout option through a Shopify Payments App, starts once Mulla is approved as a Payments Partner: see [docs/phase-2-payments-app.md](docs/phase-2-payments-app.md).

## What the app guarantees

- **The amount comes from Shopify,** never from the link. The app reads `totalOutstandingSet` and rounds it to whole RWF.
- **Only the buyer can pay or see an order.** Pay links need the order's confirmation number, which Shopify shows only to the buyer. The app proxy signature proves which store the request is for.
- **Nothing is marked paid by mistake.** Before it calls `orderMarkAsPaid`, the app checks:
  - the order isn't cancelled;
  - it's still unpaid;
  - the payment covers everything still owed.

  If any check fails, the order is tagged `mulla-review` and a note explains what to do.
- **Retries are safe.**
  - Each attempt has a deterministic idempotency key, so double clicks can't create two charges.
  - Webhooks and polls may arrive twice or out of order.
  - If Shopify fails partway through an order update, the poller finishes it later.
- **Test and live stay separate.**
  - Each mode has its own key and webhook secret.
  - A test event can never settle a live payment.
  - Test payments are tagged `mulla-test`.
- **Secrets are encrypted at rest** with AES-256-GCM, and keys are never sent back to the browser.
- **Minimal customer data.** The app reads order fields only (protected customer data level 1). It doesn't read names, emails, phone numbers, addresses or the order status page URL.

## Requirements

- Node.js 22.12 or newer
- [Shopify CLI](https://shopify.dev/docs/apps/tools/cli) and access to the Shopify app in the Dev Dashboard
- A development store with its currency set to **RWF**
- A Mulla test key (`sk_test_…`) with the **CHARGES** and **WEBHOOKS** scopes and no IP restriction

## Run it locally

1. Install and configure:

   ```bash
   npm install
   cp .env.example .env
   ```

   In `.env`, set `APP_ENCRYPTION_KEY` to the output of `openssl rand -hex 32`. Keep `DATABASE_URL="file:dev.sqlite"`.
2. Create the local database:

   ```bash
   npx prisma migrate deploy
   ```

3. Link the Shopify app, once per machine:

   ```bash
   shopify app config link
   ```

   This overwrites `shopify.app.toml` with the app's remote settings, which can drop the app proxy, `[network_access]` and webhooks. Check `git diff` and restore anything removed.
4. In the Dev Dashboard, under the app's **API access → Protected customer data**, select **Level 1** and save. The app can't read orders without it. The page keeps saying "Draft" until App Store review; that's normal.
5. Start it:

   ```bash
   shopify app dev
   ```

   The CLI opens a tunnel, installs the app on your dev store and serves the extension. Press **p** to open the app.
6. Follow the app's home page checklist:
   1. Save your test key in **Settings**.
   2. Create the manual payment method **Mulla Payment**.
   3. Add the **Mulla Payment** block in the checkout editor.
   4. Place a test order.

   The steps for merchants are in [docs/merchant-setup.md](docs/merchant-setup.md).

The server checks pending payments every minute by itself. To check right away, set `CRON_SECRET` in `.env` (16+ characters) and run:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<your-tunnel>/api/cron/poll
```

During development, customer error pages end with `[dev: …]`, showing the actual cause. Production shows only the plain message.

## Configuration

`shopify app dev` sets the Shopify variables itself. Locally you only need `.env` for the rest. In production, the server refuses to start if a required variable is missing or malformed.

| Variable | Required | Purpose |
| --- | --- | --- |
| `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET` | Production | The Shopify app's Client ID and secret |
| `SHOPIFY_APP_URL` | Production | Public HTTPS URL of the server |
| `SCOPES` | Production | `read_orders,write_orders,write_app_proxy` |
| `DATABASE_URL` | Yes | SQLite file (`file:dev.sqlite`) or a Postgres URL |
| `APP_ENCRYPTION_KEY` | Yes | 64 hex characters. Encrypts Mulla keys; never change it once merchants have saved keys |
| `CRON_SECRET` | No | Protects `POST /api/cron/poll` |
| `MULLA_INTERNAL_POLLER` | No | `off` disables the built-in poller (several instances) |
| `MULLA_BASE_URL` | No | Points the SDK at a local Mulla gateway |

Full details for production: [docs/deployment.md](docs/deployment.md).

## Checks and tests

```bash
npm run typecheck   # app and extension types
npm run lint        # ESLint
npm test            # Vitest, against prisma/test.sqlite built from the migrations
npm run build       # production build
```

CI runs all four, plus a Docker build (`.github/workflows/ci.yml`).

## Deploy

Deploying has two parts, in this order:

1. **Server.** DevOps runs the Docker image behind HTTPS with a persistent volume. See [docs/deployment.md](docs/deployment.md) for the image, variables, reverse proxy rules, backups and health check.
2. **Shopify.** Set `application_url` and `[auth] redirect_urls` in `shopify.app.toml` to the server's URL, then:

   ```bash
   npm run deploy
   ```

   This releases the app config (scopes, app proxy, `[network_access]`, webhooks) and the extension as a new app version for every store.

Before the first production deploy:

- **Use a separate Shopify app for development.** `shopify app dev` rewrites the app's URLs to your tunnel (`automatically_update_urls_on_dev`). Run against the production app, that breaks it for every store. Keep a second config such as `shopify.app.dev.toml` and run `shopify app dev --config dev`.
- **Keep `[network_access]` current.** Shopify requires it from December 1, 2026, for apps with an app proxy.
  - `allowed_sources = []` must stay empty.
  - `allowed_navigation_hosts` must list Mulla's checkout host (`mula-web.kayko.dev`).

## The Mulla SDK dependency

The app uses `@mulla/nodejs` features that aren't on npm yet (the `{ api_key, app_info }` client options, on the SDK's `dev` branch). A packed copy is committed in `vendor/`, so `npm install` works anywhere (CI, Docker, a fresh clone) without the SDK repo next to it.

After changing the SDK (needs `../mulla-node` with no uncommitted changes):

```bash
npm run sdk:vendor   # builds the SDK, packs vendor/mulla-nodejs-<commit>.tgz, updates package.json
npm install
```

Once a release with these features is on npm, switch to `"@mulla/nodejs": "^<version>"` and delete `vendor/`.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | `shopify app dev` |
| `npm test` | Unit tests |
| `npm run typecheck` | App and extension types |
| `npm run lint` | ESLint |
| `npm run build` | Production build |
| `npm start` | Serves the production build |
| `npm run setup` | `prisma generate` and `prisma migrate deploy` |
| `npm run deploy` | `shopify app deploy`: releases the app config and extension |
| `npm run sdk:vendor` | Repacks the Mulla SDK from `../mulla-node` into `vendor/` |

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| Store shows "There was an error in the third-party application" on a pay link | The app proxy didn't reach the app, or got an error status. The app always answers 200, so check that `shopify app dev` is running, then restart it so the proxy URL updates. |
| Pay page: `[dev: This app is not approved to use the … field]` | A query asked for protected customer data. Add only level 1 fields to `orders.server.ts`; `statusPageUrl` is level 2. |
| `Partial · ACCESS_DENIED` in the Dev Dashboard logs | Same as above, or the Protected customer data form was never saved. |
| Settings: `API_KEY_SCOPE_DENIED` or "missing the CHARGES scope" | The Mulla key lacks CHARGES (payments) or WEBHOOKS (webhook registration). Create a key with both, no IP restriction. |
| "Webhook missing" after saving a key | The key lacks WEBHOOKS. Payments still settle through the poller within a minute. |
| Checkout editor: "No blocks available" | `shopify app dev` isn't running or failed to start, or the app isn't installed on that store. |
| `shopify app dev`: "Could not find a product variant" | The dev store has no products. Add one. |
| `shopify app dev`: "not approved to subscribe to webhook topics containing protected customer data" | Save the Protected customer data form (step 4 of Run it locally). |
| Customer sees "Different payment method" | The order's payment method name doesn't contain "Mulla" and doesn't match the custom name in Settings. |
| Mulla checkout: "Request failed with status 400" after entering a number | The number was typed with a leading 0 after +250 (`0780…`). Enter `780…`. This is on Mulla's checkout page, not in this app. |

## License

MIT
