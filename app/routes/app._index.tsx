import type { ReactNode } from "react";
import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";

import { fetchSetupFacts, type AdminGraphql, type SetupFacts } from "../lib/orders.server";
import { DEFAULT_GATEWAY_NAME, PaymentStatus } from "../lib/payments.server";
import { services } from "../lib/services.server";
import { setupSteps, type StepId } from "../lib/setup.server";
import { REQUIRED_KEY_SCOPES } from "../lib/constants";
import { ensureShop, markReinstalled, settingsView } from "../lib/shops.server";
import { EMAIL_SNIPPET } from "../lib/snippets";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const shop = await markReinstalled(services.db, await ensureShop(services.db, session.shop));
  const settings = settingsView(shop);

  let facts: SetupFacts | null = null;
  try {
    facts = await fetchSetupFacts(admin as unknown as AdminGraphql);
  } catch (error) {
    console.warn(`[mulla] Setup check couldn't read ${session.shop} from Shopify:`, error);
  }
  const [started, testPaid, paid] = await Promise.all([
    services.db.mullaPayment.count({ where: { shopId: shop.id } }),
    services.db.mullaPayment.count({ where: { shopId: shop.id, status: PaymentStatus.SUCCESSFUL, mode: "test" } }),
    services.db.mullaPayment.count({ where: { shopId: shop.id, status: PaymentStatus.SUCCESSFUL } }),
  ]);

  const setup = setupSteps({
    mode: settings.mode,
    hasTestKey: Boolean(settings.testKey),
    hasLiveKey: Boolean(settings.liveKey),
    webhook: settings.mode === "live" ? settings.liveWebhook : settings.testWebhook,
    gatewayName: settings.gatewayName,
    facts,
    started,
    testPaid,
  });

  const storeHandle = session.shop.replace(/\.myshopify\.com$/, "");
  const adminUrl = `https://admin.shopify.com/store/${storeHandle}`;
  const editor = `${adminUrl}/settings/checkout/editor`;

  return {
    setup,
    mode: settings.mode,
    // Suggest the standard name unless the merchant set their own.
    methodName: settings.gatewayName.toLowerCase().includes("mulla") ? settings.gatewayName : DEFAULT_GATEWAY_NAME,
    currency: facts?.currencyCode ?? null,
    started,
    paid,
    links: {
      payments: `${adminUrl}/settings/payments`,
      general: `${adminUrl}/settings/general`,
      // context=apps opens the editor's app block list on that page.
      thankYouEditor: `${editor}?page=thank-you&context=apps`,
      orderStatusEditor: `${editor}?page=order-status&context=apps`,
      notifications: `${adminUrl}/settings/notifications`,
    },
  };
};

function Step({
  number,
  done,
  optional,
  title,
  children,
}: {
  number: number;
  done: boolean | null;
  optional?: boolean;
  title: string;
  children: ReactNode;
}) {
  const badge =
    done === true ? (
      <s-badge tone="success">Done</s-badge>
    ) : done === null ? (
      <s-badge tone="neutral">Couldn&apos;t check</s-badge>
    ) : (
      <s-badge tone={optional ? "neutral" : "caution"}>{optional ? "Recommended" : "To do"}</s-badge>
    );

  return (
    <s-box padding="base" borderWidth="base" borderRadius="base">
      <s-stack direction="block" gap="small">
        <s-stack direction="inline" gap="small" alignItems="center">
          {badge}
          <s-heading>
            {number}. {title}
          </s-heading>
        </s-stack>
        {children}
      </s-stack>
    </s-box>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const shopify = useAppBridge();

  return (
    <s-button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          shopify.toast.show(`Copied: ${text}`);
        } catch {
          shopify.toast.show(`Copy didn't work here. Type it instead: ${text}`, { isError: true });
        }
      }}
    >
      {label}
    </s-button>
  );
}

export default function Index() {
  const { setup, mode, methodName, currency, started, paid, links } = useLoaderData<typeof loader>();
  const done = (id: StepId) => setup.steps.find((s) => s.id === id)?.done ?? null;

  return (
    <s-page heading="Mulla Payment">
      {setup.ready ? (
        <s-banner tone="success" heading="Customers can pay with Mulla">
          {mode === "live"
            ? "Live mode is on: payments are real."
            : "You're in test mode: payments use Mulla's sandbox. Go live in Settings when you're ready."}
        </s-banner>
      ) : (
        <s-banner tone="info" heading={`Setup: ${setup.doneCount} of ${setup.total} steps done`}>
          Each step below checks itself. Come back to this page after each one.
        </s-banner>
      )}

      <s-section heading="Set up Mulla Payment">
        <s-stack direction="block" gap="base">
          <Step number={1} done={done("key")} title="Connect your Mulla account">
            <s-paragraph>
              In the Mulla dashboard, create a secret key with the scopes{" "}
              <s-text type="strong">{REQUIRED_KEY_SCOPES.join(" and ")}</s-text>, without an IP restriction. Start with a
              test key (sk_test_…), then paste it in Settings.
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button href="/app/settings" variant={done("key") ? "secondary" : "primary"}>
                Open Settings
              </s-button>
            </s-stack>
          </Step>

          <Step number={2} done={done("webhook")} optional title="Instant payment updates">
            <s-paragraph>
              Set up automatically when you save a key, so orders are marked paid within seconds. Without it the app
              still checks pending payments every minute. If it shows as missing, click Register webhook in Settings.
            </s-paragraph>
          </Step>

          <Step number={3} done={done("currency")} title="Set the store currency to RWF">
            <s-paragraph>
              Mulla takes payments in Rwandan francs.{" "}
              {currency && currency !== "RWF" ? (
                <>
                  Your store currency is <s-text type="strong">{currency}</s-text>. Change it under Store defaults →
                  Currency display.
                </>
              ) : (
                "Your store currency is RWF."
              )}
            </s-paragraph>
            {done("currency") !== true && (
              <s-stack direction="inline" gap="base">
                <s-button href={links.general} target="_blank">
                  Open store details
                </s-button>
              </s-stack>
            )}
          </Step>

          <Step number={4} done={done("method")} title="Add Mulla as a payment method">
            <s-paragraph>
              In Payments settings, under Manual payment methods, choose Create custom payment method and name it{" "}
              <s-text type="strong">{methodName}</s-text>. Any name containing &quot;Mulla&quot; works. For Additional
              details, write: &quot;After placing your order, tap Pay with Mulla to pay with MTN Mobile Money or Airtel
              Money.&quot;
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button href={links.payments} target="_blank" variant={done("method") ? "secondary" : "primary"}>
                Open Payments settings
              </s-button>
              <CopyButton text={methodName} label="Copy name" />
            </s-stack>
            {done("method") === false && (
              <s-paragraph>
                <s-text color="subdued">This turns to Done once an order is placed with it.</s-text>
              </s-paragraph>
            )}
          </Step>

          <Step number={5} done={done("block")} title="Add the Pay with Mulla button">
            <s-paragraph>
              Customers pay from a button on the Thank-you and Order status pages. Each link opens the checkout editor:
              click Add block, choose <s-text type="strong">Mulla Payment</s-text>, then Save. The button only appears on
              orders paid with Mulla, so the editor preview stays empty.
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button href={links.thankYouEditor} target="_blank" variant={done("block") ? "secondary" : "primary"}>
                Add to Thank-you page
              </s-button>
              <s-button href={links.orderStatusEditor} target="_blank">
                Add to Order status page
              </s-button>
            </s-stack>
          </Step>

          <Step number={6} done={done("test_payment")} title="Place a test order">
            <s-paragraph>
              With a test key saved, place an order on your store with {methodName}, tap Pay with Mulla on the Thank-you
              page, and pay with a Mulla sandbox number. The order becomes Paid and is tagged mulla-paid and mulla-test.
            </s-paragraph>
          </Step>

          <Step number={7} done={done("live")} title="Go live">
            <s-paragraph>
              Add a live key (sk_live_…) with the same scopes in Settings, then click Go live. Customers then pay real
              money.
            </s-paragraph>
            <s-stack direction="inline" gap="base">
              <s-button href="/app/settings">Open Settings</s-button>
            </s-stack>
          </Step>
        </s-stack>
      </s-section>

      <s-section heading="Optional: payment reminder in the confirmation email">
        <s-paragraph>
          In{" "}
          <s-link href={links.notifications} target="_blank">
            Notifications → Order confirmation
          </s-link>
          , paste this where you want the reminder. It only shows on unpaid Mulla orders.
        </s-paragraph>
        <s-box padding="base" background="subdued" borderRadius="base">
          <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
            <code>{EMAIL_SNIPPET.replace("{{GATEWAY}}", methodName)}</code>
          </pre>
        </s-box>
        <s-stack direction="inline" gap="base">
          <CopyButton text={EMAIL_SNIPPET.replace("{{GATEWAY}}", methodName)} label="Copy code" />
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="Status">
        <s-stack direction="block" gap="small">
          <s-stack direction="inline" gap="small" alignItems="center">
            <s-text>Mode:</s-text>
            <s-badge tone={mode === "live" ? "success" : "warning"}>{mode === "live" ? "Live" : "Test"}</s-badge>
          </s-stack>
          <s-paragraph>
            {paid} paid of {started} started. <s-link href="/app/payments">View payments</s-link>
          </s-paragraph>
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
