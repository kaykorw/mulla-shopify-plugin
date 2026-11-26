# Phase 2: native checkout with a Payments App

Phase 1 needs no approval, but customers pay *after* the order is placed. Phase 2 makes Mulla a real payment option inside Shopify checkout: the customer is sent to Mulla and comes back to a paid order.

## Prerequisite (not code)

Kayko must be accepted into the **Shopify Payments Partner** program, apply through the Partner dashboard, and pass Shopify's payments app review. Until that happens, Shopify will not let an offsite payments extension go live.

## Design

Shopify requires payments apps to be standalone, so Phase 2 is a **second app** in the same repository, sharing `app/lib`:

- `shopify.app.payments.toml`: its own client id; scopes `write_payment_gateways,write_payment_sessions`.
- `extensions/mulla-offsite/`: an offsite payments extension with:
  - `payment_session_url`
  - `refund_session_url`
  - supported countries RW and currencies RWF
  - capture and void left unsupported, because Mulla charges are captured immediately.
- `routes/payments.session.tsx`:
  1. Verifies Shopify's request signature.
  2. Calls the same Mulla checkout creation `startPayment` uses (keyed by the payment session id instead of an order).
  3. Returns `{ redirect_url: checkoutUrl }`.
- On a Mulla webhook or poll: call the Payments Apps GraphQL API `paymentSessionResolve` or `paymentSessionReject`, retrying as Shopify specifies. `applyChargeUpdate` already gives the final status; only the "sync" step differs from Phase 1.
- `refund_session_url`: Mulla has no refund API yet, so reject with a clear reason, and refund manually from the Mulla dashboard. If Mulla adds refunds (or payouts are used for them), map them here.

## Before starting

The exact extension type names, payload fields and API versions are confirmed against the Payments Apps docs for the API version current at that time. Then start with:

```bash
shopify app config use shopify.app.payments.toml
shopify app generate extension --template payments_offsite   # or the name Shopify uses then
```

The Phase 1 app can stay installed alongside Phase 2. Merchants switch by turning on the new payment method and removing the manual one.
