# Changelog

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
