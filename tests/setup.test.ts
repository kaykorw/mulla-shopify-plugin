import { describe, expect, it, vi } from "vitest";

import { configProblems } from "../app/lib/config.server";
import { isMullaGateway } from "../app/lib/payments.server";
import type { PollDeps } from "../app/lib/poller.server";
import { createPollTick, internalPollerEnabled } from "../app/lib/scheduler.server";
import { setupSteps, type SetupInput } from "../app/lib/setup.server";

describe("payment method matching", () => {
  it("accepts any method with Mulla in its name, ignoring case and spaces", () => {
    expect(isMullaGateway(["Mulla Payment"])).toBe(true);
    expect(isMullaGateway(["  pay with   MULLA "])).toBe(true);
    expect(isMullaGateway(["Cash on Delivery (COD)", "Mulla"])).toBe(true);
  });

  it("accepts the shop's custom name, and nothing else", () => {
    expect(isMullaGateway(["Mobile Money (MTN / Airtel)"], "mobile money (mtn / airtel)")).toBe(true);
    expect(isMullaGateway(["Mobile Money (MTN / Airtel)"])).toBe(false);
    expect(isMullaGateway(["Bank transfer"], "")).toBe(false);
    expect(isMullaGateway([], "Mulla Payment")).toBe(false);
  });
});

describe("setup checklist", () => {
  const fresh: SetupInput = {
    mode: "test",
    hasTestKey: false,
    hasLiveKey: false,
    webhook: false,
    gatewayName: "Mulla Payment",
    facts: { currencyCode: "USD", recentGatewayNames: [] },
    started: 0,
    testPaid: 0,
  };
  const status = (input: SetupInput) => Object.fromEntries(setupSteps(input).steps.map((s) => [s.id, s.done]));

  it("starts with everything to do", () => {
    const summary = setupSteps(fresh);
    expect(summary.doneCount).toBe(0);
    expect(summary.ready).toBe(false);
    expect(summary.steps.find((s) => s.id === "webhook")?.optional).toBe(true);
  });

  it("checks each step from real data", () => {
    expect(
      status({
        ...fresh,
        hasTestKey: true,
        webhook: true,
        facts: { currencyCode: "RWF", recentGatewayNames: ["Shopify Payments", "Mulla Payment"] },
      }),
    ).toEqual({ key: true, webhook: true, currency: true, method: true, block: false, test_payment: false, live: false });
  });

  it("reports what it couldn't check instead of guessing", () => {
    const s = status({ ...fresh, facts: null });
    expect(s.currency).toBeNull();
    expect(s.method).toBeNull();
  });

  it("counts a started payment as proof the method and button work", () => {
    const summary = setupSteps({ ...fresh, hasTestKey: true, facts: { currencyCode: "RWF", recentGatewayNames: [] }, started: 1 });
    expect(Object.fromEntries(summary.steps.map((s) => [s.id, s.done]))).toMatchObject({ method: true, block: true });
    // Ready without the webhook (optional), a test payment or going live.
    expect(summary.ready).toBe(true);
  });

  it("is only live with a live key in live mode", () => {
    expect(status({ ...fresh, mode: "live", hasLiveKey: true }).live).toBe(true);
    expect(status({ ...fresh, mode: "test", hasLiveKey: true }).live).toBe(false);
    // The key step follows the current mode.
    expect(status({ ...fresh, mode: "live", hasTestKey: true }).key).toBe(false);
  });
});

describe("production configuration", () => {
  const good = {
    SHOPIFY_API_KEY: "k",
    SHOPIFY_API_SECRET: "s",
    SHOPIFY_APP_URL: "https://mulla-shopify.example.com",
    SCOPES: "read_orders,write_orders,write_app_proxy",
    DATABASE_URL: "postgresql://db",
    APP_ENCRYPTION_KEY: "a".repeat(64),
  };

  it("accepts a complete configuration; CRON_SECRET is optional", () => {
    expect(configProblems(good)).toEqual([]);
    expect(configProblems({ ...good, CRON_SECRET: "x".repeat(16) })).toEqual([]);
  });

  it("names every problem", () => {
    const problems = configProblems({ ...good, SHOPIFY_API_SECRET: " ", SHOPIFY_APP_URL: "http://x", APP_ENCRYPTION_KEY: "short", CRON_SECRET: "123" });
    expect(problems).toHaveLength(4);
    expect(problems.join(" ")).toMatch(/SHOPIFY_API_SECRET.*https.*openssl rand -hex 32.*CRON_SECRET/s);
  });
});

describe("built-in poller", () => {
  it("is on unless turned off", () => {
    expect(internalPollerEnabled({})).toBe(true);
    expect(internalPollerEnabled({ MULLA_INTERNAL_POLLER: "on" })).toBe(true);
    expect(internalPollerEnabled({ MULLA_INTERNAL_POLLER: " OFF " })).toBe(false);
    expect(internalPollerEnabled({ MULLA_INTERNAL_POLLER: "0" })).toBe(false);
  });

  it("never overlaps runs and never throws", async () => {
    let release!: () => void;
    const findMany = vi.fn(() => new Promise<never[]>((resolve) => (release = () => resolve([]))));
    const deps = { db: { mullaPayment: { findMany } }, mullaFactory: vi.fn(), adminFor: vi.fn() } as unknown as PollDeps;
    const log = { info: vi.fn(), error: vi.fn() };
    const tick = createPollTick(deps, log);

    const first = tick();
    await tick(); // Still running: skipped.
    expect(findMany).toHaveBeenCalledTimes(1);
    release();
    await first;

    findMany.mockImplementationOnce(() => Promise.reject(new Error("db down")));
    await expect(tick()).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledWith("[mulla] Poller run failed:", expect.any(Error));
  });
});
