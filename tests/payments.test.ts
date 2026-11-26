import { uuidFromSeed } from "@mulla/nodejs";
import { beforeEach, describe, expect, it } from "vitest";

import type { ChargeUpdate } from "../app/lib/charge-update";
import { encrypt, safeEqual } from "../app/lib/crypto.server";
import { fetchOrder } from "../app/lib/orders.server";
import {
  applyChargeUpdate,
  checkOrderPayable,
  nextStatus,
  PayError,
  startPayment,
  syncOrder,
} from "../app/lib/payments.server";
import { checkoutSession, createShop, db, FakeAdmin, fakeMulla, fakeOrder, LIVE_KEY, resetDb, TEST_KEY } from "./helpers";

const GATEWAY = "Mobile Money (MTN / Airtel)";

async function loadOrder(admin: FakeAdmin, id = "1001") {
  return (await fetchOrder(admin, id))!;
}

function update(overrides: Partial<ChargeUpdate> = {}): ChargeUpdate {
  return {
    chargeId: "chg_1",
    status: "SUCCESSFUL",
    amount: 25000,
    currency: "RWF",
    reference: "CHG20261125AAAA",
    transactionId: null,
    source: "webhook",
    failureMessage: null,
    phoneNumber: "0788123456",
    provider: "MTN_RW",
    ...overrides,
  };
}

beforeEach(resetDb);

describe("checkOrderPayable", () => {
  const check = async (overrides: Parameters<typeof fakeOrder>[0], confirmation: string | null = "XPAV284CT") => {
    const admin = new FakeAdmin(fakeOrder(overrides));

    return checkOrderPayable(await loadOrder(admin), { gatewayName: GATEWAY, confirmation, safeEqual });
  };

  it("accepts a pending RWF order placed with the Mulla method", async () => {
    expect(await check({})).toBeNull();
    expect(await check({}, "xpav284ct")).toBeNull();
    expect(await check({ paymentGatewayNames: ["mobile money  (mtn / airtel) "] })).toBeNull();
    expect(await check({ displayFinancialStatus: "PARTIALLY_PAID", outstanding: 5000 })).toBeNull();
  });

  it("treats a wrong or missing confirmation number as not found", async () => {
    expect(await check({}, "WRONG")).toBe("order_not_found");
    expect(await check({}, null)).toBe("order_not_found");
    expect(await check({ confirmationNumber: null })).toBe("order_not_found");
    expect(checkOrderPayable(null, { gatewayName: GATEWAY, confirmation: "X", safeEqual })).toBe("order_not_found");
  });

  it("refuses orders that should not be paid with Mulla", async () => {
    expect(await check({ cancelledAt: "2026-11-25T10:00:00Z" })).toBe("order_cancelled");
    expect(await check({ displayFinancialStatus: "PAID" })).toBe("already_paid");
    expect(await check({ displayFinancialStatus: "AUTHORIZED" })).toBe("not_payable");
    expect(await check({ paymentGatewayNames: ["Cash on Delivery (COD)"] })).toBe("wrong_gateway");
    expect(await check({ currencyCode: "USD" })).toBe("unsupported_currency");
    expect(await check({ outstanding: 5 })).toBe("amount_too_small");
    expect(await check({ outstanding: 0 })).toBe("already_paid");
    expect(await check({ outstanding: Number.NaN })).toBe("not_payable");
  });
});

describe("startPayment", () => {
  it("creates a checkout session from Shopify's amount and records it", async () => {
    const shop = await createShop();
    const admin = new FakeAdmin(fakeOrder({ outstanding: 25000.4 }));
    const mulla = fakeMulla();
    mulla.transport.pushJson(checkoutSession());

    const started = await startPayment({ db, mullaFactory: mulla.factory }, shop, await loadOrder(admin));

    expect(started.reused).toBe(false);
    expect(started.checkoutUrl).toBe("https://pay.mulla.app/c/cs_1?token=t");
    expect(mulla.keys).toEqual([TEST_KEY]);
    const request = mulla.transport.lastRequest!;
    expect(request.url).toMatch(/\/charges\/checkout$/);
    expect(request.headers["x-idempotency-key"]).toBe(uuidFromSeed(`mulla-shopify:${shop.id}:1001:1`));
    expect(mulla.transport.lastBody).toMatchObject({
      amount: 25000,
      currency: "RWF",
      reason: "Order #1001",
      metadata: { source: "shopify", shop: "demo.myshopify.com", order_id: "1001", attempt: 1 },
    });
    // Back to the pay link (the order status URL is protected customer data, so it isn't read).
    const urls = mulla.transport.lastBody as { success_url: string; cancel_url: string };
    expect(urls.success_url).toMatch(/^https:\/\/demo\.myshopify\.com\/apps\/mulla\/pay\/1001\?c=[^&]+&r=done$/);
    expect(urls.cancel_url).toMatch(/^https:\/\/demo\.myshopify\.com\/apps\/mulla\/pay\/1001\?c=[^&]+&r=cancel$/);

    const row = await db.mullaPayment.findFirstOrThrow();
    expect(row).toMatchObject({ orderId: "1001", chargeId: "chg_1", sessionId: "cs_1", amount: 25000, attempt: 1, mode: "test", status: "PENDING" });
    expect(row.nextPollAt).not.toBeNull();
  });

  it("reuses a pending session instead of creating another", async () => {
    const shop = await createShop();
    const admin = new FakeAdmin(fakeOrder());
    const mulla = fakeMulla();
    mulla.transport.pushJson(checkoutSession());
    const deps = { db, mullaFactory: mulla.factory };

    await startPayment(deps, shop, await loadOrder(admin));
    const again = await startPayment(deps, shop, await loadOrder(admin));

    expect(again.reused).toBe(true);
    mulla.transport.assertSentCount(1);
  });

  it("starts a new attempt once the previous one failed or is about to expire", async () => {
    const shop = await createShop();
    const admin = new FakeAdmin(fakeOrder());
    const mulla = fakeMulla();
    mulla.transport
      .pushJson(checkoutSession({ expires_at: new Date(Date.now() + 30_000).toISOString() }))
      .pushJson(checkoutSession({ id: "cs_2", charge: "chg_2" }));
    const deps = { db, mullaFactory: mulla.factory };

    await startPayment(deps, shop, await loadOrder(admin));
    const second = await startPayment(deps, shop, await loadOrder(admin));

    expect(second.reused).toBe(false);
    expect(second.payment.attempt).toBe(2);
    expect(mulla.transport.lastRequest!.headers["x-idempotency-key"]).toBe(uuidFromSeed(`mulla-shopify:${shop.id}:1001:2`));
  });

  it("uses the live key in live mode", async () => {
    const shop = await createShop({ mode: "live", liveKeyEnc: encrypt(LIVE_KEY) });
    const mulla = fakeMulla();
    mulla.transport.pushJson(checkoutSession());

    const started = await startPayment({ db, mullaFactory: mulla.factory }, shop, await loadOrder(new FakeAdmin(fakeOrder())));

    expect(mulla.keys).toEqual([LIVE_KEY]);
    expect(started.payment.mode).toBe("live");
  });

  it("reports a missing key as not configured", async () => {
    const shop = await createShop({ mode: "live" });
    const mulla = fakeMulla();

    await expect(
      startPayment({ db, mullaFactory: mulla.factory }, shop, await loadOrder(new FakeAdmin(fakeOrder()))),
    ).rejects.toMatchObject({ code: "not_configured" } satisfies Partial<PayError>);
    mulla.transport.assertNothingSent();
  });
});

describe("applyChargeUpdate and syncOrder", () => {
  async function pendingPayment(mode = "test") {
    const shop = await createShop();
    const payment = await db.mullaPayment.create({
      data: {
        shopId: shop.id,
        orderId: "1001",
        orderName: "#1001",
        mode,
        attempt: 1,
        sessionId: "cs_1",
        chargeId: "chg_1",
        checkoutUrl: "https://pay.mulla.app/c/cs_1",
        amount: 25000,
      },
    });

    return { shop, payment };
  }

  it("follows the status rules", () => {
    expect(nextStatus("PENDING", "SUCCESSFUL")).toBe("SUCCESSFUL");
    expect(nextStatus("PENDING", "FAILED")).toBe("FAILED");
    expect(nextStatus("PENDING", "PENDING")).toBeNull();
    expect(nextStatus("FAILED", "SUCCESSFUL")).toBe("SUCCESSFUL");
    expect(nextStatus("CANCELLED", "SUCCESSFUL")).toBe("SUCCESSFUL");
    expect(nextStatus("SUCCESSFUL", "FAILED")).toBeNull();
    expect(nextStatus("EXPIRED", "FAILED")).toBeNull();
  });

  it("marks the order paid, tags and notes it, once", async () => {
    const { shop } = await pendingPayment();
    const admin = new FakeAdmin(fakeOrder({ note: "Leave at the gate" }));

    const first = await applyChargeUpdate({ db }, shop.id, update(), "test");
    expect(first.outcome).toBe("updated");
    if (first.outcome !== "updated") throw new Error();
    expect(await syncOrder({ db, admin }, first.payment)).toBe("marked_paid");

    const order = admin.orders.get("1001")!;
    expect(order.displayFinancialStatus).toBe("PAID");
    expect(order.tags).toEqual(["mulla-paid", "mulla-test"]);
    expect(order.note).toBe(
      "Leave at the gate\nMulla: received RWF 25,000 via MTN Mobile Money 078****456 (ref CHG20261125AAAA). [TEST: no money moved]",
    );
    const row = await db.mullaPayment.findFirstOrThrow();
    expect(row).toMatchObject({ status: "SUCCESSFUL", orderSynced: true, payer: "078****456", nextPollAt: null });

    // The same webhook again (or the poller seeing the same charge) changes nothing.
    const second = await applyChargeUpdate({ db }, shop.id, update(), "test");
    expect(second.outcome).toBe("unchanged");
    if (second.outcome === "unknown_charge") throw new Error();
    expect(await syncOrder({ db, admin }, second.payment)).toBe("nothing_to_do");
    expect(admin.count("MullaMarkPaid")).toBe(1);
  });

  it("finishes a sync that failed halfway without flagging a duplicate", async () => {
    const { shop } = await pendingPayment();
    const admin = new FakeAdmin(fakeOrder());
    admin.failNext.add("MullaTagsAdd");

    const result = await applyChargeUpdate({ db }, shop.id, update(), "test");
    if (result.outcome !== "updated") throw new Error();
    await expect(syncOrder({ db, admin }, result.payment)).rejects.toThrow(/MullaTagsAdd failed/);
    const failed = await db.mullaPayment.findFirstOrThrow();
    expect(failed).toMatchObject({ orderSynced: false, syncError: expect.stringContaining("returned errors") });

    expect(await syncOrder({ db, admin }, failed)).toBe("marked_paid");
    const order = admin.orders.get("1001")!;
    expect(order.tags).toEqual(["mulla-paid", "mulla-test"]);
    expect(order.tags).not.toContain("mulla-review");
    expect(admin.count("MullaMarkPaid")).toBe(1);
  });

  it("flags an order that was already paid another way", async () => {
    const { shop } = await pendingPayment();
    const admin = new FakeAdmin(fakeOrder({ displayFinancialStatus: "PAID", outstanding: 0 }));

    const result = await applyChargeUpdate({ db }, shop.id, update(), "test");
    if (result.outcome !== "updated") throw new Error();

    expect(await syncOrder({ db, admin }, result.payment)).toBe("needs_review");
    expect(admin.orders.get("1001")!.tags).toEqual(["mulla-review"]);
    expect(admin.orders.get("1001")!.note).toContain("already paid");
    expect(admin.count("MullaMarkPaid")).toBe(0);
  });

  it("does not mark paid when more is owed than was paid (order edited)", async () => {
    const { shop } = await pendingPayment();
    const admin = new FakeAdmin(fakeOrder({ outstanding: 30000 }));

    const result = await applyChargeUpdate({ db }, shop.id, update(), "test");
    if (result.outcome !== "updated") throw new Error();

    expect(await syncOrder({ db, admin }, result.payment)).toBe("needs_review");
    expect(admin.orders.get("1001")!.note).toContain("RWF 30,000 is still outstanding");
    expect(admin.orders.get("1001")!.displayFinancialStatus).toBe("PENDING");
  });

  it("records a payment approved after the order was cancelled", async () => {
    const { shop, payment } = await pendingPayment();
    await db.mullaPayment.update({ where: { id: payment.id }, data: { status: "CANCELLED", orderSynced: true } });
    const admin = new FakeAdmin(fakeOrder({ cancelledAt: "2026-11-25T10:00:00Z" }));

    const result = await applyChargeUpdate({ db }, shop.id, update(), "test");
    if (result.outcome !== "updated") throw new Error();

    expect(await syncOrder({ db, admin }, result.payment)).toBe("needs_review");
    expect(admin.orders.get("1001")!.note).toContain("cancelled");
  });

  it("notes a failure and lets the customer retry", async () => {
    const { shop } = await pendingPayment();
    const admin = new FakeAdmin(fakeOrder());

    const result = await applyChargeUpdate({ db }, shop.id, update({ status: "FAILED", failureMessage: "Insufficient funds" }), "test");
    if (result.outcome !== "updated") throw new Error();

    expect(await syncOrder({ db, admin }, result.payment)).toBe("noted");
    expect(admin.orders.get("1001")!.note).toContain("payment attempt 1 failed: Insufficient funds");
    expect(admin.orders.get("1001")!.displayFinancialStatus).toBe("PENDING");

    // A late success for the same charge still wins.
    const late = await applyChargeUpdate({ db }, shop.id, update(), "test");
    expect(late.outcome).toBe("updated");
  });

  it("ignores unknown charges and the other mode's events", async () => {
    const { shop } = await pendingPayment("live");

    expect((await applyChargeUpdate({ db }, shop.id, update({ chargeId: "other" }))).outcome).toBe("unknown_charge");
    expect((await applyChargeUpdate({ db }, shop.id, update(), "test")).outcome).toBe("mode_mismatch");
    expect((await db.mullaPayment.findFirstOrThrow()).status).toBe("PENDING");
  });
});
