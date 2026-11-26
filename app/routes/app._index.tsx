import type { ReactNode } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { services } from "../lib/services.server";
import { ensureShop, markReinstalled, settingsView } from "../lib/shops.server";
import { EMAIL_SNIPPET } from "../lib/snippets";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await markReinstalled(services.db, await ensureShop(services.db, session.shop));
  const settings = settingsView(shop);
  const [paid, total] = await Promise.all([
    services.db.mullaPayment.count({ where: { shopId: shop.id, status: "SUCCESSFUL" } }),
    services.db.mullaPayment.count({ where: { shopId: shop.id } }),
  ]);
  const live = settings.mode === "live";
  const storeHandle = session.shop.replace(/\.myshopify\.com$/, "");
  const admin = `https://admin.shopify.com/store/${storeHandle}`;

  return {
    settings,
    hasKey: Boolean(live ? settings.liveKey : settings.testKey),
    webhook: live ? settings.liveWebhook : settings.testWebhook,
    paid,
    total,
    links: {
      payments: `${admin}/settings/payments`,
      checkoutEditor: `${admin}/settings/checkout/editor`,
      notifications: `${admin}/settings/notifications`,
    },
  };
};

function Step({ done, title, children }: { done: boolean | null; title: string; children: ReactNode }) {
  return (
    <s-box padding="base" borderWidth="base" borderRadius="base">
      <s-stack direction="block" gap="small">
        <s-stack direction="inline" gap="small" alignItems="center">
          {done !== null && <s-badge tone={done ? "success" : "neutral"}>{done ? "Done" : "To do"}</s-badge>}
          <s-heading>{title}</s-heading>
        </s-stack>
        {children}
      </s-stack>
    </s-box>
  );
}

export default function Index() {
  const { settings, hasKey, webhook, paid, total, links } = useLoaderData<typeof loader>();

  return (
    <s-page heading="Mulla Mobile Money">
      <s-section heading="Set up">
        <s-stack direction="block" gap="base">
          <Step done={hasKey} title="1. Add your Mulla key">
            <s-paragraph>
              Paste a test key (sk_test_…) from the Mulla dashboard to try everything with sandbox payments first.{" "}
              <s-link href="/app/settings">Open settings</s-link>
            </s-paragraph>
          </Step>
          <Step done={webhook} title="2. Webhook">
            <s-paragraph>
              Registered automatically with your key, so orders are marked paid within seconds. Without it the app still
              checks pending payments every minute.
            </s-paragraph>
          </Step>
          <Step done={null} title="3. Add the manual payment method">
            <s-paragraph>
              In{" "}
              <s-link href={links.payments} target="_blank">
                Settings → Payments
              </s-link>
              , under Manual payment methods, create a custom method named exactly{" "}
              <s-text type="strong">{settings.gatewayName}</s-text>. As additional details, write something like: “After
              placing your order, tap Pay with Mobile Money and approve the payment on your phone.”
            </s-paragraph>
          </Step>
          <Step done={null} title="4. Add the Pay block to the Thank-you and Order status pages">
            <s-paragraph>
              Open the{" "}
              <s-link href={links.checkoutEditor} target="_blank">
                checkout editor
              </s-link>
              , switch to the Thank you page, add the Mulla Mobile Money block and save. Repeat on the Order status page.
            </s-paragraph>
          </Step>
          <Step done={null} title="5. Remind customers in the confirmation email (optional)">
            <s-paragraph>
              In{" "}
              <s-link href={links.notifications} target="_blank">
                Notifications → Order confirmation
              </s-link>
              , paste this where you want the reminder:
            </s-paragraph>
            <s-box padding="base" background="subdued" borderRadius="base">
              <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                <code>{EMAIL_SNIPPET.replace("{{GATEWAY}}", settings.gatewayName)}</code>
              </pre>
            </s-box>
          </Step>
          <Step done={paid > 0} title="6. Place a test order">
            <s-paragraph>
              In test mode with the store currency set to RWF, place an order with {settings.gatewayName}, tap Pay with
              Mobile Money on the Thank-you page and approve with a sandbox number. The order becomes Paid and is tagged
              mulla-test.
            </s-paragraph>
          </Step>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Status">
        <s-stack direction="block" gap="small">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-text>Mode:</s-text>
            <s-badge tone={settings.mode === "live" ? "success" : "warning"}>
              {settings.mode === "live" ? "Live" : "Test"}
            </s-badge>
          </s-stack>
          <s-paragraph>
            {paid} paid of {total} started. <s-link href="/app/payments">View payments</s-link>
          </s-paragraph>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
