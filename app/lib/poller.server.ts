import type { MullaPayment, PrismaClient, Shop } from "@prisma/client";

import { chargeUpdateFromCharge } from "./charge-update";
import { apiKeyFor, isMode, type MullaClientFactory } from "./mulla.server";
import type { AdminGraphql } from "./orders.server";
import { applyChargeUpdate, PaymentStatus, syncOrder, type Clock } from "./payments.server";

/**
 * Fallback for missed webhooks, run every minute by an external cron (POST /api/cron/poll).
 * Works on rows whose nextPollAt is due:
 *  - PENDING payments: ask Mulla for the charge status, with backoff, for up to a day.
 *  - final payments whose Shopify order sync failed: retry the sync, with backoff, up to 20 times.
 */
export interface PollDeps extends Clock {
  db: PrismaClient;
  mullaFactory: MullaClientFactory;
  adminFor: (shopDomain: string) => Promise<AdminGraphql>;
}

export interface PollSummary {
  checked: number;
  updated: number;
  synced: number;
  errors: number;
}

const MINUTE = 60_000;
const STOP_POLLING_AFTER_MS = 24 * 60 * MINUTE;
const MAX_SYNC_TRIES = 20;

/** 1, 1, 2, 2, 5, 5, 10 … then every 30 minutes. */
export function pendingBackoffMs(pollCount: number): number {
  const steps = [1, 1, 2, 2, 5, 5, 10, 10, 15];

  return (steps[pollCount] ?? 30) * MINUTE;
}

export function syncBackoffMs(tries: number): number {
  return Math.min(2 ** tries, 60) * MINUTE;
}

export async function pollDuePayments(deps: PollDeps, limit = 50): Promise<PollSummary> {
  const now = deps.now ? deps.now() : new Date();
  const due = await deps.db.mullaPayment.findMany({
    where: {
      nextPollAt: { lte: now },
      OR: [
        // Cancelled orders too: a prompt already sent can still be approved, and that must be recorded.
        { status: { in: [PaymentStatus.PENDING, PaymentStatus.CANCELLED] } },
        { orderSynced: false },
      ],
      shop: { uninstalledAt: null },
    },
    include: { shop: true },
    orderBy: { nextPollAt: "asc" },
    take: limit,
  });

  const summary: PollSummary = { checked: due.length, updated: 0, synced: 0, errors: 0 };
  const admins = new Map<string, Promise<AdminGraphql>>();
  const adminFor = (domain: string) => {
    if (!admins.has(domain)) admins.set(domain, deps.adminFor(domain));

    return admins.get(domain)!;
  };

  for (const row of due) {
    try {
      const outcome = await pollOne(deps, now, row, adminFor);
      if (outcome.updated) summary.updated++;
      if (outcome.synced) summary.synced++;
    } catch (error) {
      summary.errors++;
      await scheduleRetry(deps.db, row, now, error);
    }
  }

  return summary;
}

/**
 * Checks one payment right away, for a customer back from Mulla's checkout and waiting on the
 * result page. Same steps as the poller; a failure is left to the poller's normal retries.
 */
export async function refreshPayment(
  deps: Omit<PollDeps, "adminFor">,
  row: MullaPayment & { shop: Shop },
  admin: AdminGraphql,
): Promise<MullaPayment> {
  const now = deps.now ? deps.now() : new Date();
  const adminFor = async () => admin;
  try {
    await pollOne({ ...deps, adminFor }, now, row, adminFor);
  } catch (error) {
    await scheduleRetry(deps.db, row, now, error);
  }

  return (await deps.db.mullaPayment.findUnique({ where: { id: row.id } })) ?? row;
}

async function pollOne(
  deps: PollDeps,
  now: Date,
  row: MullaPayment & { shop: Shop },
  adminFor: (domain: string) => Promise<AdminGraphql>,
): Promise<{ updated: boolean; synced: boolean }> {
  let payment: MullaPayment = row;
  let updated = false;

  if (payment.status === PaymentStatus.PENDING || payment.status === PaymentStatus.CANCELLED) {
    const mode = isMode(payment.mode) ? payment.mode : "test";
    const mulla = deps.mullaFactory(apiKeyFor(row.shop, mode), mode);
    const update = chargeUpdateFromCharge(await mulla.charges.retrieve(payment.chargeId));
    const result = update ? await applyChargeUpdate(deps, row.shopId, update, mode) : null;

    if (result?.outcome === "updated") {
      payment = result.payment;
      updated = true;
    } else {
      // Stop once Mulla has a final answer (e.g. a cancelled order's charge expired) or after a day.
      const settled = update !== null && update.status !== "PENDING";
      const tooOld = now.getTime() - payment.createdAt.getTime() > STOP_POLLING_AFTER_MS;
      await deps.db.mullaPayment.update({
        where: { id: payment.id },
        data: {
          pollCount: { increment: 1 },
          nextPollAt: settled || tooOld ? null : new Date(now.getTime() + pendingBackoffMs(payment.pollCount)),
        },
      });

      return { updated: false, synced: false };
    }
  }

  const result = await syncOrder({ ...deps, admin: await adminFor(row.shop.domain) }, payment);

  return { updated, synced: result !== "nothing_to_do" };
}

async function scheduleRetry(db: PrismaClient, row: MullaPayment, now: Date, error: unknown): Promise<void> {
  const tries = row.pollCount + 1;
  const giveUp = row.status !== PaymentStatus.PENDING && tries >= MAX_SYNC_TRIES;
  const backoff = row.status === PaymentStatus.PENDING ? pendingBackoffMs(row.pollCount) : syncBackoffMs(row.pollCount);
  await db.mullaPayment.update({
    where: { id: row.id },
    data: {
      pollCount: tries,
      nextPollAt: giveUp ? null : new Date(now.getTime() + backoff),
      syncError: error instanceof Error ? error.message.slice(0, 500) : String(error),
    },
  });
}
