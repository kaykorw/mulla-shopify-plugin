import { beforeEach, describe, expect, it } from "vitest";

import { decrypt } from "../app/lib/crypto.server";
import {
  customerDataReport,
  forgetShopSecrets,
  redactCustomerOrders,
  redactShop,
  registerWebhook,
  saveApiKey,
  SettingsError,
  settingsView,
  webhookUrlFor,
} from "../app/lib/shops.server";
import { createShop, db, fakeMulla, LIVE_KEY, resetDb, TEST_KEY } from "./helpers";

beforeEach(resetDb);

const URL_ = "https://mulla-app.example.com/webhooks/mulla/shop1";

describe("keys", () => {
  it("checks a key with Mulla before storing it encrypted", async () => {
    const shop = await createShop({ testKeyEnc: null, testWebhookSecret: null });
    const mulla = fakeMulla();
    mulla.transport.pushJson({ data: [], total: 0, page: 1, limit: 1, total_pages: 0 });

    const saved = await saveApiKey({ db, mullaFactory: mulla.factory }, shop, "live", `  ${LIVE_KEY} `);

    expect(mulla.keys).toEqual([LIVE_KEY]);
    expect(saved.liveKeyEnc).not.toContain("sk_live");
    expect(decrypt(saved.liveKeyEnc!)).toBe(LIVE_KEY);
    expect(settingsView(saved)).toMatchObject({ liveKey: "sk_live_…wxyz", testKey: null, liveWebhook: false });
  });

  it("rejects keys for the wrong mode and keys Mulla refuses", async () => {
    const shop = await createShop();
    const mulla = fakeMulla();
    const deps = { db, mullaFactory: mulla.factory };

    await expect(saveApiKey(deps, shop, "live", TEST_KEY)).rejects.toThrow(/sk_live_/);
    mulla.transport.pushError(401, "UNAUTHORIZED", "Invalid API key");
    await expect(saveApiKey(deps, shop, "test", TEST_KEY)).rejects.toBeInstanceOf(SettingsError);
  });
});

describe("registerWebhook", () => {
  it("creates the endpoint and stores its secret", async () => {
    const shop = await createShop({ testWebhookSecret: null });
    const mulla = fakeMulla();
    mulla.transport.pushError(404, "NOT_FOUND", "No webhook endpoint").pushJson({ id: "we_1", url: URL_, secret: "whsec_new", is_active: true });

    const result = await registerWebhook({ db, mullaFactory: mulla.factory }, shop, "test", URL_);

    expect(result).toEqual({ status: "registered", url: URL_ });
    expect(mulla.transport.lastBody).toMatchObject({ url: URL_, is_active: true });
    const row = await db.shop.findUniqueOrThrow({ where: { id: shop.id } });
    expect(decrypt(row.testWebhookSecret!)).toBe("whsec_new");
  });

  it("asks before taking over an endpoint used elsewhere, then replaces it", async () => {
    const shop = await createShop({ testWebhookSecret: null });
    const mulla = fakeMulla();
    const deps = { db, mullaFactory: mulla.factory };
    mulla.transport.pushJson({ id: "we_1", url: "https://other.example/hook", is_active: true });

    expect(await registerWebhook(deps, shop, "test", URL_)).toEqual({
      status: "needs_confirmation",
      existingUrl: "https://other.example/hook",
      url: URL_,
    });
    mulla.transport.assertSentCount(1);

    mulla.transport
      .pushJson({ id: "we_1", url: "https://other.example/hook", is_active: true })
      .pushJson({ id: "we_1", url: URL_, is_active: true })
      .pushJson({ id: "we_1", url: URL_, secret: "whsec_rotated", is_active: true });
    expect((await registerWebhook(deps, shop, "test", URL_, { replace: true })).status).toBe("registered");
    const row = await db.shop.findUniqueOrThrow({ where: { id: shop.id } });
    expect(decrypt(row.testWebhookSecret!)).toBe("whsec_rotated");
  });

  it("keeps the stored secret when the endpoint already points here", async () => {
    const shop = await createShop();
    const mulla = fakeMulla();
    mulla.transport.pushJson({ id: "we_1", url: URL_, is_active: true });

    expect((await registerWebhook({ db, mullaFactory: mulla.factory }, shop, "test", URL_)).status).toBe("registered");
    mulla.transport.assertSentCount(1);
  });

  it("explains a key without the WEBHOOKS scope", async () => {
    const shop = await createShop({ testWebhookSecret: null });
    const mulla = fakeMulla();
    mulla.transport.pushError(403, "API_KEY_SCOPE_DENIED", "API key does not have the required scope");

    const attempt = registerWebhook({ db, mullaFactory: mulla.factory }, shop, "test", URL_);

    await expect(attempt).rejects.toBeInstanceOf(SettingsError);
    await expect(attempt).rejects.toThrow(/WEBHOOKS scope/);
  });

  it("builds the per-shop URL", () => {
    expect(webhookUrlFor("https://app.example.com/", { id: "abc" })).toBe("https://app.example.com/webhooks/mulla/abc");
  });
});

describe("uninstall and GDPR", () => {
  async function withPayment() {
    const shop = await createShop();
    await db.session.create({ data: { id: "s1", shop: shop.domain, state: "x", accessToken: "t" } });
    for (const orderId of ["1001", "1002"]) {
      await db.mullaPayment.create({
        data: {
          shopId: shop.id,
          orderId,
          orderName: `#${orderId}`,
          mode: "test",
          attempt: 1,
          sessionId: `cs_${orderId}`,
          chargeId: `chg_${orderId}`,
          checkoutUrl: "https://pay.mulla.app/c",
          amount: 100,
          payer: "078****456",
          nextPollAt: new Date(),
        },
      });
    }

    return shop;
  }

  it("forgets keys on uninstall but keeps history until shop/redact", async () => {
    const shop = await withPayment();
    await forgetShopSecrets(db, shop.domain);

    const row = await db.shop.findUniqueOrThrow({ where: { id: shop.id } });
    expect(row).toMatchObject({ testKeyEnc: null, liveKeyEnc: null, testWebhookSecret: null, liveWebhookSecret: null });
    expect(row.uninstalledAt).not.toBeNull();
    expect(await db.mullaPayment.count({ where: { nextPollAt: { not: null } } })).toBe(0);
    expect(await db.mullaPayment.count()).toBe(2);
  });

  it("reports and redacts a customer's orders only", async () => {
    const shop = await withPayment();

    const report = await customerDataReport(db, shop.domain, [1001]);
    expect(report).toHaveLength(1);
    expect(report[0]).toMatchObject({ orderName: "#1001", payer: "078****456" });

    expect(await redactCustomerOrders(db, shop.domain, [1001])).toBe(1);
    expect(await db.mullaPayment.count()).toBe(1);
    expect(await redactCustomerOrders(db, "other.myshopify.com", [1002])).toBe(0);
  });

  it("deletes everything on shop/redact", async () => {
    const shop = await withPayment();
    await redactShop(db, shop.domain);

    expect(await db.shop.count()).toBe(0);
    expect(await db.mullaPayment.count()).toBe(0);
    expect(await db.session.count()).toBe(0);
  });
});
