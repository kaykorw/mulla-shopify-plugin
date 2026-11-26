# Set up Mobile Money payments on your Shopify store

This takes about 10 minutes. You need a Mulla account and a store whose currency is **Rwandan franc (RWF)**.

## 1. Install the app and add your keys

1. Install **Mulla Mobile Money** from the Shopify App Store.
2. In the Mulla dashboard, go to **Developers → API keys** and copy your **test** secret key (`sk_test_…`).
3. In the app, open **Settings**, paste the key under **Test key** and click **Save key**.

The app checks the key with Mulla and sets up payment notifications (the webhook) for you.

> Mulla allows one webhook address per key. If your key already sends notifications to another site, the app asks before replacing it. If you'd rather not replace it, payments still complete: the app checks pending payments every minute instead.

## 2. Add the manual payment method

1. In Shopify admin, go to **Settings → Payments**.
2. Under **Manual payment methods**, choose **Create custom payment method**.
3. Name it exactly **Mobile Money (MTN / Airtel)**. If you use another name, enter the same name in the app's Settings under **Payment method name**.
4. Under **Additional details**, write something like:
   > After placing your order, tap **Pay with Mobile Money** and approve the payment on your phone.
5. Save.

## 3. Add the Pay block to the Thank-you and Order status pages

1. Go to **Settings → Checkout** and click **Customize**.
2. At the top, switch to the **Thank you** page.
3. Click **Add app block** and choose **Mulla Mobile Money**. Place it near the top, then **Save**.
4. Switch to the **Order status** page and do the same.

The block only shows for unpaid orders in RWF placed with a manual payment method.

## 4. Remind customers in the confirmation email (optional)

Customers who close the Thank-you page can still pay from their order page. To add a link to the order confirmation email:

1. Go to **Settings → Notifications → Order confirmation**, then **Edit code**.
2. Paste the snippet shown on the app's home page where you want the reminder, for example after the order summary. It looks like this:

```liquid
{% if financial_status == "pending" %}
  {% assign mulla_gateway = "Mobile Money (MTN / Airtel)" %}
  {% for transaction in transactions %}
    {% if transaction.gateway_display_name == mulla_gateway %}
      <p>Your order is waiting for payment.
        <a href="{{ order_status_url }}">Pay with Mobile Money</a>
        to approve it on your phone.</p>
      {% break %}
    {% endif %}
  {% endfor %}
{% endif %}
```

3. Click **Preview** to check it, then **Save**.

## 5. Place a test order

1. Make sure the app is in **Test** mode (the home page shows the mode).
2. Place an order on your store and choose **Mobile Money (MTN / Airtel)**.
3. On the Thank-you page, tap **Pay**, choose a network, enter a sandbox test number and approve.
4. In Shopify admin, the order is now **Paid** and tagged `mulla-paid` and `mulla-test`, with a note showing the Mulla reference.

Test payments move no money, but they do mark orders as paid. Cancel or delete your test orders afterwards.

## 6. Go live

1. In Settings, paste your **live** key (`sk_live_…`) and save.
2. Click **Go live**.

From now on customers pay real money. Your Mulla dashboard shows every payment.

## What you'll see on orders

| Tag | Meaning |
| --- | --- |
| `mulla-paid` | Paid with Mobile Money; the order was marked paid automatically. |
| `mulla-test` | Paid in test mode: no money moved. |
| `mulla-review` | Money was received but the order wasn't marked paid automatically. Examples: the order was cancelled, already paid, or edited to a higher total. The order note says what to do; refunds are made from the Mulla dashboard. |

A failed or expired attempt adds a note to the order. The customer can try again from the Order status page.

## Questions

- **Can customers pay in other currencies?** No. Mulla payments are in RWF only.
- **Refunds?** Refund from the Mulla dashboard, then record the refund on the Shopify order.
- **The Pay block doesn't show.** Check that:
  - the order is in RWF;
  - it is unpaid;
  - it was placed with your manual payment method;
  - the block is added to both pages in the checkout editor.
