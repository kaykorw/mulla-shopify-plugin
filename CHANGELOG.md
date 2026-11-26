# Changelog

## Unreleased

### Features

- Renamed to **Mulla Payment**. Customers see "Pay with Mulla", with MTN Mobile Money and Airtel Money listed as today's options, ready for more Mulla payment methods.
- Any manual payment method with "Mulla" in its name is recognised automatically. The exact-name setting is now only for custom names.
- Setup checklist on the home page checks each step by itself (key, webhook, store currency, payment method, Pay button, test payment, go live), with one-click links to the right Shopify settings and copy buttons.
- Clearer key errors: public key pasted, test/live key in the wrong field, missing CHARGES scope.
- After paying on Mulla, customers return to a page that shows the result (received, confirming, failed or cancelled) and checks Mulla straight away.
- Built-in poller: pending payments are checked every minute without an external cron job (`MULLA_INTERNAL_POLLER=off` to disable).
- `GET /healthz` for uptime monitors, and the server refuses to start in production when required settings are missing.

### Fixes

- The app no longer reads the order status page URL, which Shopify treats as protected customer data (level 2). Level 1 access is enough.
- Customer pages are always sent with status 200, so the app proxy shows the app's message instead of Shopify's generic error page.

## [0.3.0](https://github.com/kaykorw/mulla-shopify-plugin/compare/v0.2.0...v0.3.0) (2026-11-26)


### Features

* Update README for clarity and improved structure ([e021ded](https://github.com/kaykorw/mulla-shopify-plugin/commit/e021ded2c2399e377c536089ad2329f47e0600b3))

## [0.2.0](https://github.com/kaykorw/mulla-shopify-plugin/compare/v0.1.0...v0.2.0) (2026-11-26)


### Features

* Enhance Mulla payment integration with new features and improvements ([7f51f1a](https://github.com/kaykorw/mulla-shopify-plugin/commit/7f51f1a9c72edf13c0bd8189a6882f15a0c862e5))
* Refactor Mulla Payment setup and improve configuration checks ([6d19ec2](https://github.com/kaykorw/mulla-shopify-plugin/commit/6d19ec20298feaf2a18035fb67a06069d48c7b8b))
* **tests:** add comprehensive test suite for payments, shops, and webhook handling ([997e1d8](https://github.com/kaykorw/mulla-shopify-plugin/commit/997e1d890836a6eac959478b933aad439165f742))

## 0.1.0 (2026-11-25)

First version (Phase 1: no Payments Partner approval needed).

### Features

- Customers pay with MTN Mobile Money or Airtel Money right after ordering, from a Pay block on the Thank-you and Order status pages. Payment runs on Mulla's hosted checkout.
- Orders are marked paid automatically, tagged `mulla-paid` and given a note with the Mulla reference. Updates arrive by webhook, with a polling fallback.
- Safety checks:
  - The amount always comes from Shopify.
  - Pay links require the order's confirmation number.
  - Orders that are cancelled, already paid or edited are flagged with `mulla-review` instead of being marked paid.
  - Test-mode payments are tagged `mulla-test`.
- Admin pages: onboarding checklist, settings (test/live keys encrypted at rest, automatic webhook registration, test webhook), and a payments list.
- Mandatory GDPR webhooks and cleanup on uninstall.
