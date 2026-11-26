# Deploying Mulla for Shopify

The app is one Node.js server, the React Router build, plus a database. Shopify hosts the extension and the app config when you run `npm run deploy`.

## 1. Database

- **SQLite** (the default in `prisma/schema.prisma`) is fine for a single instance with a persistent disk, for example a Fly.io volume or a Render disk. Set `DATABASE_URL="file:/data/mulla.sqlite"`.
- **Postgres** is recommended for production and needed if you run several instances.
  1. Change `provider = "sqlite"` to `provider = "postgresql"` in `prisma/schema.prisma`.
  2. Delete `prisma/migrations`.
  3. Run `npx prisma migrate dev --name init` against an empty Postgres database.
  4. Commit the new migrations, and set `DATABASE_URL` to the Postgres URL.

`npm run setup` (run by `docker-start`) applies migrations on boot.

## 2. Environment variables

| Variable | Notes |
| --- | --- |
| `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET` | From the Partner dashboard (Apps → your app → Client credentials). |
| `SHOPIFY_APP_URL` | Public HTTPS URL of the server, the same as `application_url` in `shopify.app.toml`. |
| `SCOPES` | `read_orders,write_orders,write_app_proxy` |
| `DATABASE_URL` | See above. |
| `APP_ENCRYPTION_KEY` | 32 random bytes as hex. **Back it up.** If you lose or change it, every merchant must re-enter their keys. |
| `CRON_SECRET` | Optional. At least 16 random characters. Only needed to call `/api/cron/poll` from an external cron. |
| `MULLA_INTERNAL_POLLER` | Optional. `off` disables the built-in poller (see section 4). |
| `NODE_ENV` | `production` |

In production the server checks these on startup and refuses to start if one is missing or malformed, with a message naming the variable.

## 3. Server

Build from this folder with `docker build -t mulla-shopify .` and expose port 3000.

- The build stage installs all dependencies, generates the Prisma client, builds, then prunes dev dependencies.
- The runtime image holds only `node_modules`, `build/` and `prisma/`. On start it runs `prisma migrate deploy` and then the server.
- `@mulla/nodejs` installs from the committed `vendor/` tarball, so nothing outside this folder is needed.
- `.dockerignore` keeps `.env` and local SQLite files out of the image. Pass configuration as environment variables at runtime.

## 4. Fallback poller

Webhooks normally mark orders paid within seconds. The poller catches anything missed, such as an endpoint that was down or a key whose webhook points elsewhere.

**One server instance (the usual setup):** nothing to do. The server runs the poller every minute by itself.

**Several instances:** running it on each is safe (every update is idempotent) but wasteful. Set `MULLA_INTERNAL_POLLER=off` and `CRON_SECRET` on all instances, then call this every minute from one cron job:

```bash
curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/cron/poll
```

It returns `{checked, updated, synced, errors}`. Each run handles at most 50 due payments.

## 5. Shopify config and extension

```bash
shopify app config link        # once, per environment
shopify app deploy             # pushes shopify.app.toml (scopes, webhooks, app proxy) and the extension
```

`[network_access]` in `shopify.app.toml` lists Mulla's hosted checkout (`mula-web.kayko.dev`) in `allowed_navigation_hosts`, so Shopify doesn't show a "you're leaving the store" page before it. If Mulla moves its checkout to another host (the backend's `CHECKOUT_BASE_URL`), add that host and deploy again. `allowed_sources = []` stays empty, because the pay page loads nothing from other servers. Shopify requires the `[network_access]` declaration from December 1, 2026, for apps with an app proxy.

After the first deploy, open the app on a store and check:

1. **Settings → Save key** registers the webhook.
2. **Send test webhook** reports success.
3. `https://<store>/apps/mulla/pay/1` shows the "Order not found" page. That proves the app proxy reaches your server.

## 6. Monitoring

- `GET /healthz` returns `{"ok":true}` when the server is up and the database answers, and 503 otherwise. Point your host's health check or uptime monitor at it.
- Errors are logged with the `[mulla]` prefix. Mulla keys never appear in logs: the SDK redacts them.
- In the database, `MullaPayment.syncError` shows orders the app couldn't update in Shopify. The admin's **Payments** page shows these rows as "order not updated". The poller retries them with backoff, up to 20 times.
