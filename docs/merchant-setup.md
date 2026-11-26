# Set up Mulla Payment on your Shopify store

It takes about 10 minutes. You need a Mulla account, and your store's currency must be **Rwandan franc (RWF)**.

The app's home page has a checklist with the same steps. Each step turns to **Done** by itself once it's set up, so you can always see what's left.

## 1. Connect your Mulla account

1. Install **Mulla Payment** from the Shopify App Store.
2. In the Mulla dashboard, create an API key:
   - **Scopes:** CHARGES and WEBHOOKS
   - **Environment:** test
   - **Allowed IPs:** leave empty
3. Copy the **secret key** (it starts with `sk_test_`). Don't use the public key (`pk_test_…`).
4. In the app, open **Settings**, paste the key under **Test key**, and click **Save key**.

The app checks the key with Mulla and sets up instant payment updates (the webhook) for you. If something's wrong, the message says exactly what to fix, such as a missing scope.

> Mulla allows one webhook address per key. If your key already sends updates to another site, the app asks before replacing it. If you'd rather keep it, payments still complete: the app checks pending payments every minute instead.

## 2. Set the store currency to RWF

Go to **Settings → Store details → Store defaults** and set the currency to **Rwandan Franc (RWF)**. The app's checklist shows your current currency.

## 3. Add Mulla as a payment method

1. On the app's home page, click **Open Payments settings**. Or, in Shopify admin, go to **Settings → Payments**.
2. Under **Manual payment methods**, choose **Create custom payment method**.
3. Name it **Mulla Payment**. The **Copy name** button on the app's home page copies it. Any name containing "Mulla" works, for example "Pay with Mulla".
4. Under **Additional details**, write something like:
   > After placing your order, tap **Pay with Mulla** to pay with MTN Mobile Money or Airtel Money.
5. Click **Save**.

## 4. Add the Pay with Mulla button

Customers pay from a button on the **Thank-you** page, right after ordering, and on the **Order status** page, which they can open later.

1. On the app's home page, click **Add to Thank-you page**. The checkout editor opens.
2. Click **Add block**, choose **Mulla Payment**, and click **Save**.
3. Back on the app's home page, click **Add to Order status page** and do the same.

The editor preview stays empty: the button only appears on unpaid orders placed with Mulla. That's normal.

## 5. Place a test order

1. Check that the app is in **Test** mode. The home page shows the mode.
2. On your store, place an order and choose **Mulla Payment** at checkout.
3. On the Thank-you page, tap **Pay with Mulla**. Choose MTN or Airtel and pay with a Mulla sandbox number. Enter the number without the leading 0, for example `780000000`.
4. You come back to your store on a **Payment received** page. In Shopify admin, the order is now **Paid** and tagged `mulla-paid` and `mulla-test`, with a note showing the Mulla reference.

Test payments move no money, but they do mark orders as paid. Cancel or delete your test orders afterwards.

## 6. Go live

1. In the Mulla dashboard, create a **live** key with the same scopes (CHARGES and WEBHOOKS).
2. In the app's **Settings**, paste it under **Live key** and click **Save key**.
3. Click **Go live**.

From now on, customers pay real money. Your Mulla dashboard shows every payment.

## Optional: payment reminder in the confirmation email

Customers who close the Thank-you page can still pay from their order page. To add a reminder link to the order confirmation email:

1. On the app's home page, under **Optional: payment reminder**, click **Copy code**.
2. In Shopify admin, go to **Settings → Notifications → Order confirmation**, then **Edit code**.
3. Paste the code where you want the reminder, for example after the order summary.
4. Click **Preview** to check it, then **Save**.

The reminder only appears on unpaid orders placed with Mulla.

## What you'll see on orders

| Tag | Meaning |
| --- | --- |
| `mulla-paid` | Paid with Mulla; the order was marked paid automatically. |
| `mulla-test` | Paid in test mode: no money moved. |
| `mulla-review` | Money was received but the order wasn't marked paid automatically. Examples: the order was cancelled, already paid, or edited to a higher total. The order note says what to do; refunds are made from the Mulla dashboard. |

A failed or expired attempt adds a note to the order. The customer can try again from the Order status page.

## Questions

- **Can customers pay in other currencies?** No. Mulla payments are in RWF only.
- **Refunds?** Refund from the Mulla dashboard, then record the refund on the Shopify order.
- **The Pay with Mulla button doesn't show.** Check that:
  - the order is in RWF;
  - it is unpaid;
  - it was placed with a payment method that has "Mulla" in its name (or the custom name in the app's Settings);
  - the block is added in the checkout editor (step 4).
- **The customer sees "Different payment method".** The order was placed with a method that doesn't contain "Mulla". Rename the method in **Settings → Payments**, or enter its name under **Payment method name** in the app's Settings.
- **"Mulla payments unavailable".** No Mulla key is saved yet, or the app was reinstalled. Open the app and save your key in Settings.
