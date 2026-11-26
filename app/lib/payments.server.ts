import { ChargeStatus, providerLabel, uuidFromSeed, type Provider } from "@mulla/nodejs";
import { Prisma, type MullaPayment, type PrismaClient, type Shop } from "@prisma/client";

import { isFinalStatus, maskPhone, type ChargeUpdate } from "./charge-update";
import { APP_NAME, apiKeyFor, isMode, type Mode, type MullaClientFactory } from "./mulla.server";
import {
  addOrderTags,
  appendOrderNote,
  fetchOrder,
  markOrderAsPaid,
  type AdminGraphql,
  type ShopifyOrder,
} from "./orders.server";

/**
 * Core payment logic, shared by the pay route, the Mulla webhook, the poller and (Phase 2) the
 * Payments App. Everything here is idempotent: webhooks and polls may arrive twice or out of order.
 */

export const SUPPORTED_CURRENCY = "RWF";
export const MIN_AMOUNT = 10;
export const PAID_TAG = "mulla-paid";
export const REVIEW_TAG = "mulla-review";
export const TEST_TAG = "mulla-test";
/** Reuse a pending session only if the customer still has this long to finish it. */
const REUSE_MARGIN_MS = 90_000;
const FIRST_POLL_DELAY_MS = 60_000;
const SESSION_LIFETIME_MS = 10 * 60_000;

export const PaymentStatus = {
  PENDING: "PENDING",
  SUCCESSFUL: "SUCCESSFUL",
  FAILED: "FAILED",
  EXPIRED: "EXPIRED",
  CANCELLED: "CANCELLED",
} as const;

export type PayErrorCode =
  | "order_not_found"
  | "order_cancelled"
  | "already_paid"
  | "not_payable"
  | "wrong_gateway"
  | "unsupported_currency"
  | "amount_too_small"
  | "not_configured";

export class PayError extends Error {
  constructor(readonly code: PayErrorCode, message?: string) {
    super(message ?? code);
  }
}

const PAYABLE_FINANCIAL_STATUSES = new Set(["PENDING", "PARTIALLY_PAID"]);
const PAID_FINANCIAL_STATUSES = new Set(["PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);

export interface Clock {
  now?: () => Date;
}

function nowOf(deps: Clock): Date {
  return deps.now ? deps.now() : new Date();
}

/** Name suggested to merchants for the manual payment method. Any name containing "Mulla" works. */
export const DEFAULT_GATEWAY_NAME = "Mulla Payment";

export function normalizeGatewayName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Whether an order was placed with the shop's Mulla payment method: any manual method whose name
 * contains "Mulla" ("Mulla Payment", "Pay with Mulla"…), or the custom name set in the app's
 * Settings. Matching ignores case and extra spaces, so a typo in setup can't block payments.
 */
export function isMullaGateway(gatewayNames: string[], customName?: string | null): boolean {
  const custom = customName ? normalizeGatewayName(customName) : "";

  return gatewayNames.some((name) => {
    const normalized = normalizeGatewayName(name);

    return normalized.includes("mulla") || (custom !== "" && normalized === custom);
  });
}

/** Whole RWF the customer still owes; RWF has no minor unit. */
export function amountDue(order: Pick<ShopifyOrder, "outstanding">): number {
  return Math.round(order.outstanding.amount);
}

/**
 * Decides whether an order may be paid with Mulla. The confirmation number (shown only to the
 * buyer on the Thank-you and Order status pages) stops anyone from paying, or reading the amount
 * of, an order just by guessing its id. A wrong code reports "not found" so ids can't be probed.
 */
export function checkOrderPayable(
  order: ShopifyOrder | null,
  options: { gatewayName: string; confirmation: string | null | undefined; safeEqual: (a: string, b: string) => boolean },
): PayErrorCode | null {
  if (!order || !order.confirmationNumber || !options.confirmation) return "order_not_found";
  if (!options.safeEqual(order.confirmationNumber.toUpperCase(), options.confirmation.trim().toUpperCase())) {
    return "order_not_found";
  }
  if (order.cancelledAt) return "order_cancelled";
  const financial = order.displayFinancialStatus ?? "";
  if (PAID_FINANCIAL_STATUSES.has(financial)) return "already_paid";
  if (!PAYABLE_FINANCIAL_STATUSES.has(financial)) return "not_payable";
  if (!isMullaGateway(order.paymentGatewayNames, options.gatewayName)) return "wrong_gateway";
  if (order.outstanding.currencyCode !== SUPPORTED_CURRENCY) return "unsupported_currency";
  const amount = amountDue(order);
  if (!Number.isFinite(amount)) return "not_payable";
  if (amount <= 0) return "already_paid";
  if (amount < MIN_AMOUNT) return "amount_too_small";

  return null;
}

/** Where the app proxy serves pay links (prefix + subpath in shopify.app.toml). */
export const PAY_PATH = "/apps/mulla/pay";
export type PayReturn = "done" | "cancel";

/**
 * The pay link for an order, as a path on the storefront. With `returned`, it's the page Mulla's
 * checkout sends the customer back to: it shows the outcome instead of starting a new payment.
 */
export function payLinkPath(orderId: string, confirmation: string, returned?: PayReturn): string {
  const params = new URLSearchParams({ c: confirmation });
  if (returned) params.set("r", returned);

  return `${PAY_PATH}/${encodeURIComponent(orderId)}?${params.toString()}`;
}

export interface StartPaymentDeps extends Clock {
  db: PrismaClient;
  mullaFactory: MullaClientFactory;
}

export interface StartedPayment {
  payment: MullaPayment;
  checkoutUrl: string;
  reused: boolean;
}

/** Creates (or reuses) a Mulla checkout session for an order already checked with checkOrderPayable. */
export async function startPayment(deps: StartPaymentDeps, shop: Shop, order: ShopifyOrder): Promise<StartedPayment> {
  const now = nowOf(deps);
  const mode: Mode = isMode(shop.mode) ? shop.mode : "test";
  const amount = amountDue(order);

  const latest = await deps.db.mullaPayment.findFirst({
    where: { shopId: shop.id, orderId: order.id },
    orderBy: { attempt: "desc" },
  });
  if (
    latest &&
    latest.status === PaymentStatus.PENDING &&
    latest.mode === mode &&
    latest.amount === amount &&
    latest.expiresAt &&
    latest.expiresAt.getTime() - now.getTime() > REUSE_MARGIN_MS
  ) {
    return { payment: latest, checkoutUrl: latest.checkoutUrl, reused: true };
  }

  let apiKey: string;
  try {
    apiKey = apiKeyFor(shop, mode);
  } catch {
    throw new PayError("not_configured");
  }

  const attempt = (latest?.attempt ?? 0) + 1;
  const mulla = deps.mullaFactory(apiKey, mode);
  // Back to the pay link, which reports the outcome. (The order status page URL is protected
  // customer data, so the app doesn't read it.) The myshopify domain redirects to the primary one.
  const storefront = `https://${shop.domain}`;
  const confirmation = order.confirmationNumber ?? "";
  const session = await mulla.charges.createCheckout(
    {
      amount,
      currency: SUPPORTED_CURRENCY,
      reason: `Order ${order.name}`,
      application: "Shopify",
      metadata: { source: "shopify", shop: shop.domain, order_id: order.id, order_name: order.name, attempt },
      successUrl: storefront + payLinkPath(order.id, confirmation, "done"),
      cancelUrl: storefront + payLinkPath(order.id, confirmation, "cancel"),
    },
    // Same order + attempt → same key, so a double click or a retried request can't create two charges.
    { idempotencyKey: uuidFromSeed(`${APP_NAME}:${shop.id}:${order.id}:${attempt}`) },
  );
  if (!session.checkoutUrl || !session.charge) {
    throw new Error("Mulla returned a checkout session without a checkout URL or charge id.");
  }

  try {
    const payment = await deps.db.mullaPayment.create({
      data: {
        shopId: shop.id,
        orderId: order.id,
        orderName: order.name,
        mode,
        attempt,
        sessionId: session.id,
        chargeId: session.charge,
        checkoutUrl: session.checkoutUrl,
        amount,
        currency: SUPPORTED_CURRENCY,
        expiresAt: session.expiresAt ?? new Date(now.getTime() + SESSION_LIFETIME_MS),
        nextPollAt: new Date(now.getTime() + FIRST_POLL_DELAY_MS),
      },
    });

    return { payment, checkoutUrl: payment.checkoutUrl, reused: false };
  } catch (error) {
    // A concurrent request for the same attempt got there first (same idempotency key, same session).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await deps.db.mullaPayment.findUnique({
        where: { shopId_orderId_attempt: { shopId: shop.id, orderId: order.id, attempt } },
      });
      if (existing) return { payment: existing, checkoutUrl: existing.checkoutUrl, reused: true };
    }
    throw error;
  }
}

/** The status a payment moves to after an update, or null when nothing changes. */
export function nextStatus(current: string, update: ChargeStatus): string | null {
  if (current === PaymentStatus.SUCCESSFUL || update === ChargeStatus.PENDING) return null;
  // Money moved: success wins even over a local failure, expiry or cancellation.
  if (update === ChargeStatus.SUCCESSFUL) return PaymentStatus.SUCCESSFUL;

  return current === PaymentStatus.PENDING ? update : null;
}

export type ApplyOutcome =
  | { outcome: "unknown_charge" }
  | { outcome: "mode_mismatch"; payment: MullaPayment }
  | { outcome: "unchanged"; payment: MullaPayment }
  | { outcome: "updated"; payment: MullaPayment };

/**
 * Records a charge update. Returns the payment so the caller can sync the order
 * (see syncOrder); safe to call any number of times with the same update.
 */
export async function applyChargeUpdate(
  deps: { db: PrismaClient } & Clock,
  shopId: string,
  update: ChargeUpdate,
  mode?: Mode,
): Promise<ApplyOutcome> {
  for (let tries = 0; tries < 3; tries++) {
    const payment = await deps.db.mullaPayment.findUnique({
      where: { shopId_chargeId: { shopId, chargeId: update.chargeId } },
    });
    if (!payment) return { outcome: "unknown_charge" };
    // A test-key webhook must never settle a payment made with the live key, or the other way round.
    if (mode && payment.mode !== mode) return { outcome: "mode_mismatch", payment };

    const status = nextStatus(payment.status, update.status);
    if (status === null) return { outcome: "unchanged", payment };

    const changed = await deps.db.mullaPayment.updateMany({
      where: { id: payment.id, status: payment.status },
      data: {
        status,
        reference: update.reference ?? payment.reference,
        provider: update.provider ?? payment.provider,
        payer: maskPhone(update.phoneNumber) ?? payment.payer,
        failure: status === PaymentStatus.SUCCESSFUL ? null : (update.failureMessage ?? payment.failure),
        settledAt: nowOf(deps),
        orderSynced: false,
        syncError: null,
        pollCount: 0,
        // Let the poller retry the order sync if the caller's own sync fails.
        nextPollAt: new Date(nowOf(deps).getTime() + FIRST_POLL_DELAY_MS),
      },
    });
    if (changed.count === 1) {
      const fresh = await deps.db.mullaPayment.findUniqueOrThrow({ where: { id: payment.id } });

      return { outcome: "updated", payment: fresh };
    }
    // Another webhook/poll changed it between our read and write: read again.
  }

  throw new Error(`Could not record the update for charge ${update.chargeId} after concurrent changes.`);
}

function rwf(amount: number): string {
  return `RWF ${amount.toLocaleString("en-US")}`;
}

function describePayer(payment: MullaPayment): string {
  const provider = payment.provider ? (providerLabel(payment.provider as Provider) ?? payment.provider) : "Mulla";

  return payment.payer ? `${provider} ${payment.payer}` : provider;
}

export type SyncResult = "marked_paid" | "noted" | "needs_review" | "order_missing" | "nothing_to_do";

/**
 * Brings the Shopify order in line with a final payment: marks it paid (only when the payment
 * covers what is still owed), tags it and leaves a note. Throws on Shopify errors so the caller
 * (webhook → Mulla retries; poller → backoff) tries again.
 */
export async function syncOrder(
  deps: { db: PrismaClient; admin: AdminGraphql } & Clock,
  payment: MullaPayment,
): Promise<SyncResult> {
  if (payment.orderSynced || !isFinalStatus(payment.status)) return "nothing_to_do";

  let result: SyncResult;
  try {
    result = await updateShopifyOrder(deps.admin, payment);
  } catch (error) {
    await deps.db.mullaPayment.update({
      where: { id: payment.id },
      data: { syncError: error instanceof Error ? error.message.slice(0, 500) : String(error) },
    });
    throw error;
  }

  await deps.db.mullaPayment.update({
    where: { id: payment.id },
    data: {
      orderSynced: true,
      syncError: result === "order_missing" ? "Order not found in Shopify" : null,
      nextPollAt: null,
    },
  });

  return result;
}

async function updateShopifyOrder(admin: AdminGraphql, payment: MullaPayment): Promise<SyncResult> {
  if (payment.status === PaymentStatus.CANCELLED) return "nothing_to_do";

  const order = await fetchOrder(admin, payment.orderId);
  if (!order) return "order_missing";

  const test = payment.mode === "test" ? " [TEST: no money moved]" : "";
  const ref = payment.reference ?? payment.chargeId;

  if (payment.status !== PaymentStatus.SUCCESSFUL) {
    const what = payment.status === PaymentStatus.EXPIRED ? "expired" : "failed";
    const reason = payment.failure ? `: ${payment.failure}` : "";
    await appendOrderNote(
      admin,
      order,
      `Mulla: payment attempt ${payment.attempt} ${what}${reason} (ref ${ref}).${test} The customer can try again from the order status page.`,
    );

    return "noted";
  }

  const paidLine = `Mulla: received ${rwf(payment.amount)} via ${describePayer(payment)} (ref ${ref}).${test}`;
  const financial = order.displayFinancialStatus ?? "";
  const outstanding = amountDue(order);
  const tags = payment.mode === "test" ? [PAID_TAG, TEST_TAG] : [PAID_TAG];

  // Our note goes in before orderMarkAsPaid. If it's there and the order is paid, a previous sync
  // did the work and failed after it (e.g. on tagsAdd): finish up instead of flagging a duplicate.
  const ours = (order.note ?? "").includes(paidLine);
  if (ours && !order.cancelledAt && (PAID_FINANCIAL_STATUSES.has(financial) || outstanding <= 0)) {
    await addOrderTags(admin, order.gid, tags);

    return "marked_paid";
  }

  let problem: string | null = null;
  if (order.cancelledAt) {
    problem = "The order was cancelled, so it was not marked paid. Refund the customer from the Mulla dashboard if needed.";
  } else if (PAID_FINANCIAL_STATUSES.has(financial) || outstanding <= 0) {
    problem = "The order was already paid. If this was a second payment, refund it from the Mulla dashboard.";
  } else if (!PAYABLE_FINANCIAL_STATUSES.has(financial)) {
    problem = `The order's payment status is ${financial}, so it was not marked paid. Check it manually.`;
  } else if (outstanding > payment.amount) {
    problem = `${rwf(outstanding)} is still outstanding, so the order was not marked paid. Collect the difference or adjust the order.`;
  }

  if (problem) {
    await addOrderTags(admin, order.gid, [REVIEW_TAG]);
    await appendOrderNote(admin, order, `${paidLine} ${problem}`);

    return "needs_review";
  }

  await appendOrderNote(admin, order, paidLine);
  await markOrderAsPaid(admin, order.gid);
  await addOrderTags(admin, order.gid, tags);

  return "marked_paid";
}
