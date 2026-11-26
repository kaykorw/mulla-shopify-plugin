import { AuthenticationError, NotFoundError, PermissionError, type WebhookEndpoint } from "@mulla/nodejs";
import type { PrismaClient, Shop } from "@prisma/client";

import { encrypt } from "./crypto.server";
import { apiKeyFor, keyMatchesMode, maskKey, webhookSecretFor, type Mode, type MullaClientFactory } from "./mulla.server";
import { DEFAULT_GATEWAY_NAME } from "./payments.server";

export interface ShopDeps {
  db: PrismaClient;
  mullaFactory: MullaClientFactory;
}

/** Returns the shop row, creating it on first visit (or reviving it after a reinstall). */
export async function ensureShop(db: PrismaClient, domain: string): Promise<Shop> {
  return db.shop.upsert({
    where: { domain },
    // The column's database default is the old name; new shops get the current suggestion.
    create: { domain, gatewayName: DEFAULT_GATEWAY_NAME },
    update: {},
  });
}

export async function markReinstalled(db: PrismaClient, shop: Shop): Promise<Shop> {
  return shop.uninstalledAt ? db.shop.update({ where: { id: shop.id }, data: { uninstalledAt: null } }) : shop;
}

export function webhookUrlFor(appUrl: string, shop: Pick<Shop, "id">): string {
  return `${appUrl.replace(/\/+$/, "")}/webhooks/mulla/${shop.id}`;
}

/** What the settings page may show: never a key or secret, only masks and flags. */
export interface ShopSettingsView {
  mode: Mode;
  gatewayName: string;
  testKey: string | null;
  liveKey: string | null;
  testWebhook: boolean;
  liveWebhook: boolean;
}

export function settingsView(shop: Shop): ShopSettingsView {
  const mask = (mode: Mode) => {
    try {
      return maskKey(apiKeyFor(shop, mode));
    } catch {
      return null;
    }
  };

  return {
    mode: shop.mode === "live" ? "live" : "test",
    gatewayName: shop.gatewayName,
    testKey: mask("test"),
    liveKey: mask("live"),
    testWebhook: Boolean(shop.testWebhookSecret),
    liveWebhook: Boolean(shop.liveWebhookSecret),
  };
}

export class SettingsError extends Error {}

/** Scopes the app's key needs, as named in the Mulla dashboard. */
export const REQUIRED_KEY_SCOPES = ["CHARGES", "WEBHOOKS"] as const;

export const KEY_SCOPE_MESSAGE =
  "This key can't take payments: it's missing the CHARGES scope. In the Mulla dashboard, create a key with the CHARGES and WEBHOOKS scopes, with no IP restriction, and paste it here.";

/** Checks a key against Mulla (one cheap read) and stores it encrypted. */
export async function saveApiKey(deps: ShopDeps, shop: Shop, mode: Mode, apiKey: string): Promise<Shop> {
  const key = apiKey.trim();
  if (!keyMatchesMode(key, mode)) {
    throw new SettingsError(
      key.startsWith("pk_")
        ? "That's a public key (pk_…). Paste the secret key (sk_…) shown next to it when the key was created."
        : mode === "live"
          ? "Live keys start with sk_live_. Paste test keys (sk_test_…) in the Test key section."
          : "Test keys start with sk_test_. Paste live keys (sk_live_…) in the Live key section.",
    );
  }
  try {
    await deps.mullaFactory(key, mode).charges.list({ limit: 1 });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      throw new SettingsError("Mulla rejected this key. Check you copied all of it, and that it isn't revoked or expired.");
    }
    if (error instanceof PermissionError) throw new SettingsError(KEY_SCOPE_MESSAGE);
    throw error;
  }

  // A new key may belong to another Mulla account: its webhook secret must be registered again.
  return deps.db.shop.update({
    where: { id: shop.id },
    data:
      mode === "live"
        ? { liveKeyEnc: encrypt(key), liveWebhookSecret: null }
        : { testKeyEnc: encrypt(key), testWebhookSecret: null },
  });
}

export async function removeApiKey(db: PrismaClient, shop: Shop, mode: Mode): Promise<Shop> {
  return db.shop.update({
    where: { id: shop.id },
    data:
      mode === "live"
        ? { liveKeyEnc: null, liveWebhookSecret: null, ...(shop.mode === "live" ? { mode: "test" } : {}) }
        : { testKeyEnc: null, testWebhookSecret: null },
  });
}

export type RegisterResult =
  | { status: "registered"; url: string }
  /** The key already has an endpoint pointing elsewhere (Mulla allows one per key). */
  | { status: "needs_confirmation"; existingUrl: string | null; url: string };

/**
 * Points the key's Mulla webhook endpoint at this shop's URL and stores the signing secret.
 * Without `replace`, an endpoint used by another integration is left alone.
 */
export const WEBHOOK_SCOPE_MESSAGE =
  "This key can't manage webhooks. In the Mulla dashboard, give the key the WEBHOOKS scope (Developers → API keys), " +
  "then click Register webhook. Until then, payments are still confirmed by checking Mulla every minute.";

export async function registerWebhook(
  deps: ShopDeps,
  shop: Shop,
  mode: Mode,
  url: string,
  options: { replace?: boolean } = {},
): Promise<RegisterResult> {
  try {
    return await doRegisterWebhook(deps, shop, mode, url, options);
  } catch (error) {
    // Mulla's /webhooks endpoints need the WEBHOOKS key scope, separate from CHARGES.
    if (error instanceof PermissionError) throw new SettingsError(WEBHOOK_SCOPE_MESSAGE);
    throw error;
  }
}

async function doRegisterWebhook(
  deps: ShopDeps,
  shop: Shop,
  mode: Mode,
  url: string,
  options: { replace?: boolean },
): Promise<RegisterResult> {
  const mulla = deps.mullaFactory(apiKeyFor(shop, mode), mode);

  let existing: WebhookEndpoint | null = null;
  try {
    existing = await mulla.webhookEndpoint.retrieve();
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
  }

  let secret: string | null;
  if (existing && existing.url === url && webhookSecretFor(shop, mode)) {
    if (existing.isActive === false) await mulla.webhookEndpoint.update({ isActive: true });
    secret = webhookSecretFor(shop, mode);
  } else if (existing) {
    if (existing.url !== url && !options.replace) {
      return { status: "needs_confirmation", existingUrl: existing.url, url };
    }
    if (existing.url !== url || existing.isActive === false) {
      await mulla.webhookEndpoint.update({ url, isActive: true });
    }
    secret = (await mulla.webhookEndpoint.rotateSecret()).secret;
  } else {
    secret = (await mulla.webhookEndpoint.create({ url, isActive: true })).secret;
  }
  if (!secret) throw new SettingsError("Mulla did not return a webhook secret. Try again.");

  await deps.db.shop.update({
    where: { id: shop.id },
    data: mode === "live" ? { liveWebhookSecret: encrypt(secret) } : { testWebhookSecret: encrypt(secret) },
  });

  return { status: "registered", url };
}

export async function sendTestWebhook(deps: ShopDeps, shop: Shop, mode: Mode) {
  try {
    return await deps.mullaFactory(apiKeyFor(shop, mode), mode).webhookEndpoint.test();
  } catch (error) {
    if (error instanceof PermissionError) throw new SettingsError(WEBHOOK_SCOPE_MESSAGE);
    throw error;
  }
}

// --- Uninstall and GDPR ---------------------------------------------------------

/** app/uninstalled: forget the keys and secrets right away; payment history stays until shop/redact. */
export async function forgetShopSecrets(db: PrismaClient, domain: string): Promise<void> {
  await db.shop.updateMany({
    where: { domain },
    data: {
      testKeyEnc: null,
      liveKeyEnc: null,
      testWebhookSecret: null,
      liveWebhookSecret: null,
      mode: "test",
      uninstalledAt: new Date(),
    },
  });
  await db.mullaPayment.updateMany({
    where: { shop: { domain }, nextPollAt: { not: null } },
    data: { nextPollAt: null },
  });
}

/** shop/redact (48 hours after uninstall): delete everything about the shop. */
export async function redactShop(db: PrismaClient, domain: string): Promise<void> {
  await db.shop.deleteMany({ where: { domain } }); // payments cascade
  await db.session.deleteMany({ where: { shop: domain } });
}

/**
 * customers/redact: the app stores no names, emails or addresses, only order ids, amounts and a
 * masked phone number per payment. Those rows are deleted for the orders Shopify lists.
 */
export async function redactCustomerOrders(db: PrismaClient, domain: string, orderIds: (string | number)[]): Promise<number> {
  if (orderIds.length === 0) return 0;
  const result = await db.mullaPayment.deleteMany({
    where: { shop: { domain }, orderId: { in: orderIds.map(String) } },
  });

  return result.count;
}

/** customers/data_request: what the app holds for the listed orders (to send to the merchant). */
export async function customerDataReport(db: PrismaClient, domain: string, orderIds: (string | number)[]) {
  if (orderIds.length === 0) return [];

  return db.mullaPayment.findMany({
    where: { shop: { domain }, orderId: { in: orderIds.map(String) } },
    select: {
      orderId: true,
      orderName: true,
      amount: true,
      currency: true,
      status: true,
      reference: true,
      provider: true,
      payer: true,
      createdAt: true,
    },
  });
}
