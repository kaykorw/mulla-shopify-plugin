import { useEffect } from "react";
import type { ActionFunctionArgs, HeadersFunction, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { MullaError } from "@mulla/nodejs";

import { REQUIRED_KEY_SCOPES } from "../lib/constants";
import { isMode, type Mode } from "../lib/mulla.server";
import { appUrl, services } from "../lib/services.server";
import {
  ensureShop,
  markReinstalled,
  registerWebhook,
  removeApiKey,
  saveApiKey,
  sendTestWebhook,
  SettingsError,
  settingsView,
  webhookUrlFor,
  type RegisterResult,
} from "../lib/shops.server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await markReinstalled(services.db, await ensureShop(services.db, session.shop));

  return { settings: settingsView(shop), webhookUrl: webhookUrlFor(appUrl(), shop) };
};

type ActionResult =
  | { ok: true; message: string; confirm?: undefined }
  | { ok: false; message: string; confirm?: undefined }
  | { ok: false; message: string; confirm: Extract<RegisterResult, { status: "needs_confirmation" }> & { mode: Mode } };

function webhookMessage(result: RegisterResult, mode: Mode): ActionResult {
  if (result.status === "registered") return { ok: true, message: `Webhook registered for ${mode} mode.` };

  return {
    ok: false,
    message: "This Mulla key already sends webhooks to another address.",
    confirm: { ...result, mode },
  };
}

export const action = async ({ request }: ActionFunctionArgs): Promise<ActionResult> => {
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");
  const modeValue = String(form.get("mode") ?? "");
  const mode: Mode = isMode(modeValue) ? modeValue : "test";
  let shop = await ensureShop(services.db, session.shop);
  const url = webhookUrlFor(appUrl(), shop);

  try {
    switch (intent) {
      case "save_key": {
        shop = await saveApiKey(services, shop, mode, String(form.get("apiKey") ?? ""));
        let registered: RegisterResult;
        try {
          registered = await registerWebhook(services, shop, mode, url);
        } catch (error) {
          // The key itself is saved and works for payments: say so, then explain the webhook problem.
          if (error instanceof SettingsError || error instanceof MullaError) {
            return { ok: false, message: `Key saved, but the webhook isn't registered. ${error.message}` };
          }
          throw error;
        }
        if (registered.status === "needs_confirmation") {
          return { ...webhookMessage(registered, mode), message: "Key saved. " + webhookMessage(registered, mode).message };
        }

        return { ok: true, message: `${mode === "live" ? "Live" : "Test"} key saved and webhook registered.` };
      }
      case "remove_key":
        await removeApiKey(services.db, shop, mode);

        return { ok: true, message: `${mode === "live" ? "Live" : "Test"} key removed.` };
      case "register_webhook":
        return webhookMessage(await registerWebhook(services, shop, mode, url, { replace: form.get("replace") === "1" }), mode);
      case "test_webhook": {
        const result = await sendTestWebhook(services, shop, mode);

        return result.ok
          ? { ok: true, message: "Mulla reached the webhook endpoint." }
          : { ok: false, message: `Mulla could not reach the endpoint${result.statusCode ? ` (HTTP ${result.statusCode})` : ""}${result.error ? `: ${result.error}` : "."}` };
      }
      case "set_mode": {
        const view = settingsView(shop);
        if (mode === "live" && !view.liveKey) return { ok: false, message: "Add a live key before switching to live mode." };
        if (mode === "test" && !view.testKey) return { ok: false, message: "Add a test key before switching to test mode." };
        await services.db.shop.update({ where: { id: shop.id }, data: { mode } });

        return { ok: true, message: mode === "live" ? "Live mode on: customers now pay for real." : "Test mode on." };
      }
      case "save_gateway": {
        const name = String(form.get("gatewayName") ?? "").trim();
        if (name.length < 2 || name.length > 100) return { ok: false, message: "Enter the payment method name (2–100 characters)." };
        await services.db.shop.update({ where: { id: shop.id }, data: { gatewayName: name } });

        return { ok: true, message: "Payment method name saved." };
      }
      default:
        return { ok: false, message: "Unknown action." };
    }
  } catch (error) {
    if (error instanceof SettingsError) return { ok: false, message: error.message };
    if (error instanceof MullaError) return { ok: false, message: `Mulla: ${error.message}` };
    throw error;
  }
};

function KeySection({ mode, masked, webhook, busy }: { mode: Mode; masked: string | null; webhook: boolean; busy: boolean }) {
  const label = mode === "live" ? "Live" : "Test";

  return (
    <s-section heading={`${label} key`}>
      <s-stack direction="block" gap="base">
        {masked ? (
          <s-stack direction="inline" gap="base" alignItems="center">
            <s-text>{masked}</s-text>
            <s-badge tone={webhook ? "success" : "warning"}>{webhook ? "Webhook registered" : "Webhook missing"}</s-badge>
          </s-stack>
        ) : (
          <s-paragraph>No {label.toLowerCase()} key yet.</s-paragraph>
        )}
        <Form method="post">
          <input type="hidden" name="intent" value="save_key" />
          <input type="hidden" name="mode" value={mode} />
          <s-stack direction="block" gap="base">
            <s-password-field
              label={`${label} secret key`}
              name="apiKey"
              placeholder={mode === "live" ? "sk_live_…" : "sk_test_…"}
              details={`Needs the ${REQUIRED_KEY_SCOPES.join(" and ")} scopes.`}
              autocomplete="off"
            />
            <s-button type="submit" variant="primary" loading={busy}>
              {masked ? "Replace key" : "Save key"}
            </s-button>
          </s-stack>
        </Form>
        {masked && (
          <s-stack direction="inline" gap="base">
            <Form method="post">
              <input type="hidden" name="intent" value="register_webhook" />
              <input type="hidden" name="mode" value={mode} />
              <s-button type="submit">{webhook ? "Re-register webhook" : "Register webhook"}</s-button>
            </Form>
            {webhook && (
              <Form method="post">
                <input type="hidden" name="intent" value="test_webhook" />
                <input type="hidden" name="mode" value={mode} />
                <s-button type="submit">Send test webhook</s-button>
              </Form>
            )}
            <Form method="post">
              <input type="hidden" name="intent" value="remove_key" />
              <input type="hidden" name="mode" value={mode} />
              <s-button type="submit" tone="critical" variant="tertiary">Remove key</s-button>
            </Form>
          </s-stack>
        )}
      </s-stack>
    </s-section>
  );
}

export default function Settings() {
  const { settings, webhookUrl } = useLoaderData<typeof loader>();
  const result = useActionData<typeof action>();
  const navigation = useNavigation();
  const shopify = useAppBridge();
  const busy = navigation.state === "submitting";

  useEffect(() => {
    if (result?.ok) shopify.toast.show(result.message);
  }, [result, shopify]);

  return (
    <s-page heading="Settings">
      {result && !result.ok && (
        <s-banner tone={result.confirm ? "warning" : "critical"} heading={result.message}>
          {result.confirm && (
            <s-stack direction="block" gap="base">
              <s-paragraph>
                Mulla allows one webhook address per key. It currently points to{" "}
                <s-text type="strong">{result.confirm.existingUrl ?? "(unknown)"}</s-text>. Replacing it stops webhooks to that
                address (another shop or integration using this key). Payments still settle without webhooks, just a minute or
                two later.
              </s-paragraph>
              <Form method="post">
                <input type="hidden" name="intent" value="register_webhook" />
                <input type="hidden" name="mode" value={result.confirm.mode} />
                <input type="hidden" name="replace" value="1" />
                <s-button type="submit" tone="critical">Replace with this shop&apos;s address</s-button>
              </Form>
            </s-stack>
          )}
        </s-banner>
      )}

      <s-section heading="Mode">
        <s-stack direction="block" gap="base">
          <s-paragraph>
            {settings.mode === "live"
              ? "Live: customers pay real money."
              : "Sandbox: payments use Mulla's sandbox. Orders are marked paid and tagged mulla-test, but no money moves."}
          </s-paragraph>
          <Form method="post">
            <input type="hidden" name="intent" value="set_mode" />
            <input type="hidden" name="mode" value={settings.mode === "live" ? "test" : "live"} />
            <s-button type="submit" tone={settings.mode === "live" ? "auto" : "critical"}>
              {settings.mode === "live" ? "Switch to test mode" : "Go live"}
            </s-button>
          </Form>
        </s-stack>
      </s-section>

      <KeySection mode="test" masked={settings.testKey} webhook={settings.testWebhook} busy={busy} />
      <KeySection mode="live" masked={settings.liveKey} webhook={settings.liveWebhook} busy={busy} />

      <s-section heading="Payment method name">
        <Form method="post">
          <input type="hidden" name="intent" value="save_gateway" />
          <s-stack direction="block" gap="base">
            <s-paragraph>
              Any manual payment method with &quot;Mulla&quot; in its name works automatically. Change this only if your
              method&apos;s name doesn&apos;t contain &quot;Mulla&quot;.
            </s-paragraph>
            <s-text-field
              label="Custom payment method name"
              name="gatewayName"
              defaultValue={settings.gatewayName}
            />
            <s-button type="submit">Save</s-button>
          </s-stack>
        </Form>
      </s-section>

      <s-section slot="aside" heading="Webhook address">
        <s-paragraph>Registered automatically when you save a key:</s-paragraph>
        <s-paragraph>
          <s-text type="strong">{webhookUrl}</s-text>
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
