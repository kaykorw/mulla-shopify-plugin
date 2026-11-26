import { MullaClient, type MullaOptions, type Transport } from "@mulla/nodejs";
import type { Shop } from "@prisma/client";

import { decryptOptional } from "./crypto.server";

export const APP_NAME = "mulla-shopify";
export const APP_VERSION = "0.3.0"; // x-release-please-version

export type Mode = "test" | "live";

export function isMode(value: unknown): value is Mode {
  return value === "test" || value === "live";
}

/** Builds a Mulla client from a secret key. Tests pass a FakeTransport. */
export type MullaClientFactory = (apiKey: string, mode: Mode) => MullaClient;

export function createMullaClientFactory(extra: Partial<MullaOptions> & { transport?: Transport } = {}): MullaClientFactory {
  return (apiKey) =>
    new MullaClient({
      api_key: apiKey,
      app_info: { name: APP_NAME, version: APP_VERSION, url: "https://github.com/kaykorw/mulla-shopify" },
      ...(process.env.MULLA_BASE_URL ? { base_url: process.env.MULLA_BASE_URL } : {}),
      ...extra,
    });
}

export const defaultMullaClientFactory: MullaClientFactory = createMullaClientFactory();

export class ShopNotConfiguredError extends Error {
  constructor(readonly domain: string, readonly mode: Mode) {
    super(`Mulla is not set up for ${domain} (${mode} mode): add a secret key in the app settings.`);
  }
}

export function apiKeyFor(shop: Pick<Shop, "domain" | "testKeyEnc" | "liveKeyEnc">, mode: Mode): string {
  const key = decryptOptional(mode === "live" ? shop.liveKeyEnc : shop.testKeyEnc);
  if (!key) throw new ShopNotConfiguredError(shop.domain, mode);

  return key;
}

export function webhookSecretFor(shop: Pick<Shop, "testWebhookSecret" | "liveWebhookSecret">, mode: Mode): string | null {
  return decryptOptional(mode === "live" ? shop.liveWebhookSecret : shop.testWebhookSecret);
}

/** Checks the key prefix matches the mode it is saved under. */
export function keyMatchesMode(apiKey: string, mode: Mode): boolean {
  return apiKey.startsWith(mode === "live" ? "sk_live_" : "sk_test_");
}

export function maskKey(apiKey: string): string {
  return apiKey.length <= 12 ? "****" : `${apiKey.slice(0, 8)}…${apiKey.slice(-4)}`;
}
