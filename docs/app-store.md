# App Store submission kit

## Listing

**App name:** Mulla Payment

**Tagline (max 62 characters):** Take MTN Mobile Money and Airtel Money payments in Rwanda

**Introduction:**
Let customers in Rwanda pay with the wallet they already use. Mulla adds a Pay with Mulla button right after checkout, and your orders are marked paid automatically.

**Details:**
- Customers pay with MTN Mobile Money or Airtel Money right after placing an order, from the Thank-you page or their order page.
- They enter their number and approve the payment on their phone. There is no card and no account to create.
- Orders are marked paid automatically and tagged, with the Mulla reference in the order note.
- A setup checklist checks each step for you, with one-click links to the right Shopify settings.
- Try everything in test mode before going live.
- Works with your existing Mulla account; payouts and reporting stay in the Mulla dashboard.

**Pricing:** Free to install. Mulla transaction fees apply (see mulla.app).

**Category:** Store management → Payments, or the closest category Shopify offers for payment-adjacent apps.

**Requirements to state on the listing:**
- A Mulla account.
- The store currency must be RWF.

**Screenshots to capture:**
1. Thank-you page with the Pay with Mulla button.
2. Mulla hosted payment page on mobile.
3. Order in admin showing Paid, the tags and the note.
4. The app's onboarding checklist.
5. The Settings page.

## Protected customer data

The app requests **order data** (level 1) only. It reads no customer fields: no name, email, phone or address. Answers for the Partner dashboard:

- **Data used:** order id, name, confirmation number, financial status, outstanding amount, currency, payment gateway names, status page URL, note and tags.
- **Purpose:** start a payment for the amount due and mark the order paid.
- **Stored:** order id and name, amount, status, Mulla reference, and the payer's masked phone number (for example 078****456). The masked number comes from Mulla, not from Shopify.
- **Retention:**
  - Kept while the app is installed.
  - On `customers/redact`, deleted for the listed orders.
  - On `shop/redact`, everything is deleted.
  - Keys and webhook secrets are deleted on `app/uninstalled`.
- **Encryption:** secrets use AES-256-GCM at rest; everything is sent over TLS.

## Privacy policy (draft for Kayko to publish)

> **Mulla Payment for Shopify: Privacy Policy**
>
> Mulla Payment ("the App") is provided by Kayko. When a merchant installs the App, we access the Shopify order information needed to collect Mulla payments: order number, amount due, currency, payment status and payment method. We do not access customer names, email addresses, phone numbers or addresses through Shopify.
>
> When a customer pays, they enter their phone number on Mulla's payment page. That payment is handled by Mulla under Mulla's privacy policy. The App stores a masked version of the number (for example 078****456), the Mulla payment reference and the payment status, so the merchant can match payments to orders.
>
> Merchants' Mulla API keys are stored encrypted and used only to create and check payments for their store.
>
> We delete a merchant's keys when the App is uninstalled, and all of the store's data 48 hours later, when Shopify sends the shop redaction request. When Shopify asks us to delete or report a customer's data, we do so for that customer's orders.
>
> Contact: privacy@kayko.rw *(replace with the real address)*

## Review checklist

- [ ] App installs and opens embedded with session tokens. No third-party cookies are needed.
- [ ] Mandatory compliance webhooks respond with 200 (`shopify app webhook trigger --topic customers/data_request` etc.).
- [ ] `app/uninstalled` removes keys; reinstalling starts clean.
- [ ] The Pay block renders only for unpaid RWF orders and fits the theme in light and dark checkout styles.
- [ ] A test order goes all the way through and becomes Paid.
- [ ] Errors are friendly: wrong confirmation number, already paid, cancelled order, Mulla down.
- [ ] The listing says a Mulla account and RWF are required.
- [ ] The reviewer gets a demo store with the app installed, a test key and step-by-step test instructions (docs/merchant-setup.md, section 5).
- [ ] Billing: none (free), so no Billing API is needed.
- [ ] Protected customer data request submitted (level 1, order data only).

## Checked in a development store before submitting

These points come from the 2026-10 docs and type definitions, but have not been exercised on a real store yet:

- [ ] App proxy: the browser lands on Mulla's page from the hand-off page. Shopify follows 30x redirects on proxy responses server-side, which is why the app returns an HTML page instead of a redirect.
- [ ] The customer-account Order status block can run `order { financialStatus }` through the Customer Account API with `api_access = true`.
- [ ] The confirmation email snippet: `transaction.gateway_display_name` matches the manual method name.
- [ ] `s-button href` to the store's own `/apps/mulla/...` URL works from the Thank-you page without network access approval.
