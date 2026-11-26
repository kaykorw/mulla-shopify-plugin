import { readFileSync } from "node:fs";

import { WebhookSigner } from "@mulla/nodejs/testing";
import { beforeEach, describe, expect, it } from "vitest";

import { encrypt } from "../app/lib/crypto.server";
import { handleMullaWebhook } from "../app/lib/mulla-webhook.server";
import { pendingBackoffMs, pollDuePayments } from "../app/lib/poller.server";
import { charge, createShop, db, FakeAdmin, fakeMulla, fakeOrder, LIVE_SECRET, resetDb, TEST_SECRET } from "./helpers";

const vector = JSON.parse(readFileSync(new URL("./fixtures/webhooks/charge_success.json", import.meta.url), "utf8"));

beforeEach(resetDb);

async function setup(options: { mode?: string; createdAt?: Date; nextPollAt?: Date | null } = {}) {
  const shop = await createShop({ liveWebhookSecret: encrypt(LIVE_SECRET) });
  const payment = await db.mullaPayment.create({
    data: {
      shopId: shop.id,
      orderId: "1001",
      orderName: "#1001",
      mode: options.mode ?? "test",
      attempt: 1,
      sessionId: "cs_1",
      chargeId: "chg_1",
      checkoutUrl: "https://pay.mulla.app/c/cs_1",
      amount: 25000,
      createdAt: options.createdAt,
      nextPollAt: options.nextPollAt === undefined ? new Date(Date.now() - 1000) : options.nextPollAt,
    },
  });
  const admin = new FakeAdmin(fakeOrder());

  return { shop, payment, admin, adminFor: async () => admin };
}

describe("Mulla webhook", () => {
  it("verifies, records and marks the order paid", async () => {
    const { shop, admin, adminFor } = await setup();
    const { body, headers } = WebhookSigner.event(
      "charge.success",
      { charge: "chg_1", status: "SUCCESSFUL", amount: 25000, currency: "RWF", reference: "CHG1" },
      TEST_SECRET,
    );

    const reply = await handleMullaWebhook({ db, adminFor }, shop.id, body, headers);

    expect(reply).toEqual({ status: 200, body: { received: true, status: "SUCCESSFUL" } });
    expect(admin.orders.get("1001")!.displayFinancialStatus).toBe("PAID");

    // Mulla retries the same delivery: still 200, nothing done twice.
    const again = await handleMullaWebhook({ db, adminFor }, shop.id, body, headers);
    expect(again.status).toBe(200);
    expect(admin.count("MullaMarkPaid")).toBe(1);
  });

  it("rejects bad signatures and unknown shops", async () => {
    const { shop, adminFor } = await setup();
    const { body, headers } = WebhookSigner.event("charge.success", { charge: "chg_1", status: "SUCCESSFUL" }, "whsec_wrong");

    expect((await handleMullaWebhook({ db, adminFor }, shop.id, body, headers)).status).toBe(400);
    expect((await handleMullaWebhook({ db, adminFor }, "nope", body, headers)).status).toBe(404);
    expect((await db.mullaPayment.findFirstOrThrow()).status).toBe("PENDING");
  });

  it("accepts the shared v1 conformance vector", async () => {
    const shop = await createShop({ testWebhookSecret: encrypt(vector.secret) });
    const reply = await handleMullaWebhook({ db, adminFor: async () => new FakeAdmin() }, shop.id, vector.body, {
      "x-webhook-signature": vector.v1_signature,
    });

    // Signed correctly, but the charge isn't one of this shop's payments: acknowledged and ignored.
    expect(reply).toEqual({ status: 200, body: { received: true, ignored: "unknown_charge" } });
  });

  it("won't let a test-key event settle a live payment", async () => {
    const { shop, admin, adminFor } = await setup({ mode: "live" });
    const { body, headers } = WebhookSigner.event("charge.success", { charge: "chg_1", status: "SUCCESSFUL" }, TEST_SECRET);

    const reply = await handleMullaWebhook({ db, adminFor }, shop.id, body, headers);

    expect(reply.body).toMatchObject({ ignored: "mode_mismatch" });
    expect(admin.count("MullaMarkPaid")).toBe(0);
  });

  it("answers 500 when Shopify can't be updated, so Mulla retries", async () => {
    const { shop, admin, adminFor } = await setup();
    admin.failNext.add("MullaOrder");
    const { body, headers } = WebhookSigner.event("charge.success", { charge: "chg_1", status: "SUCCESSFUL" }, TEST_SECRET);

    expect((await handleMullaWebhook({ db, adminFor }, shop.id, body, headers)).status).toBe(500);
    expect((await handleMullaWebhook({ db, adminFor }, shop.id, body, headers)).status).toBe(200);
    expect(admin.orders.get("1001")!.displayFinancialStatus).toBe("PAID");
  });

  it("acknowledges test and non-charge events", async () => {
    const { shop, adminFor } = await setup();
    const ping = WebhookSigner.event("webhook.test", {}, TEST_SECRET);
    const payout = WebhookSigner.event("payout.completed", { payout: "po_1", status: "COMPLETED" }, LIVE_SECRET);

    expect((await handleMullaWebhook({ db, adminFor }, shop.id, ping.body, ping.headers)).body).toMatchObject({ test: true });
    expect((await handleMullaWebhook({ db, adminFor }, shop.id, payout.body, payout.headers)).body).toMatchObject({
      ignored: "payout.completed",
    });
  });
});

describe("poller", () => {
  it("settles a payment whose webhook never came", async () => {
    const { admin, adminFor } = await setup();
    const mulla = fakeMulla();
    mulla.transport.pushJson(charge());

    const summary = await pollDuePayments({ db, mullaFactory: mulla.factory, adminFor });

    expect(summary).toEqual({ checked: 1, updated: 1, synced: 1, errors: 0 });
    expect(mulla.transport.lastRequest!.url).toMatch(/\/charges\/chg_1$/);
    expect(admin.orders.get("1001")!.displayFinancialStatus).toBe("PAID");
    expect(await db.mullaPayment.findFirstOrThrow()).toMatchObject({ status: "SUCCESSFUL", orderSynced: true, nextPollAt: null });

    // Nothing left to do on the next run.
    expect((await pollDuePayments({ db, mullaFactory: mulla.factory, adminFor })).checked).toBe(0);
  });

  it("backs off while the charge is still pending and skips rows not yet due", async () => {
    const { adminFor } = await setup();
    const mulla = fakeMulla();
    mulla.transport.pushJson(charge({ status: "PENDING" }));
    const now = new Date();

    await pollDuePayments({ db, mullaFactory: mulla.factory, adminFor, now: () => now });

    const row = await db.mullaPayment.findFirstOrThrow();
    expect(row.pollCount).toBe(1);
    expect(row.nextPollAt!.getTime()).toBe(now.getTime() + pendingBackoffMs(0));
    expect((await pollDuePayments({ db, mullaFactory: mulla.factory, adminFor, now: () => now })).checked).toBe(0);
  });

  it("stops polling a cancelled order's charge once Mulla says it expired", async () => {
    const { payment, adminFor } = await setup();
    await db.mullaPayment.update({ where: { id: payment.id }, data: { status: "CANCELLED", orderSynced: true } });
    const mulla = fakeMulla();
    mulla.transport.pushJson(charge({ status: "EXPIRED" }));

    await pollDuePayments({ db, mullaFactory: mulla.factory, adminFor });

    expect(await db.mullaPayment.findFirstOrThrow()).toMatchObject({ status: "CANCELLED", nextPollAt: null });
  });

  it("retries a failed order sync later and records the error", async () => {
    const { payment, admin, adminFor } = await setup();
    await db.mullaPayment.update({ where: { id: payment.id }, data: { status: "SUCCESSFUL", orderSynced: false } });
    admin.failNext.add("MullaMarkPaid");
    const mulla = fakeMulla();

    const summary = await pollDuePayments({ db, mullaFactory: mulla.factory, adminFor });

    expect(summary.errors).toBe(1);
    mulla.transport.assertNothingSent();
    const row = await db.mullaPayment.findFirstOrThrow();
    expect(row.syncError).toContain("returned errors");
    expect(row.nextPollAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it("gives up on a pending charge after a day", async () => {
    const { adminFor } = await setup({ createdAt: new Date(Date.now() - 25 * 3600_000) });
    const mulla = fakeMulla();
    mulla.transport.pushJson(charge({ status: "PENDING" }));

    await pollDuePayments({ db, mullaFactory: mulla.factory, adminFor });

    expect((await db.mullaPayment.findFirstOrThrow()).nextPollAt).toBeNull();
  });
});
