import { SignatureVerificationError, Webhook, type Event, type WebhookHeaders } from "@mulla/nodejs";
import type { PrismaClient } from "@prisma/client";

import { chargeUpdateFromEvent } from "./charge-update";
import { webhookSecretFor, type Mode } from "./mulla.server";
import type { AdminGraphql } from "./orders.server";
import { applyChargeUpdate, syncOrder, type Clock } from "./payments.server";

/**
 * Handles one Mulla webhook delivery for a shop. Each shop registers its own endpoint
 * (/webhooks/mulla/<shopId>) and secret, one per mode.
 *
 * Replies like the SDK's createWebhookProcessor: 400 for a bad signature (Mulla won't retry a
 * forgery forever), 500 when Shopify could not be updated (Mulla retries; so does the poller).
 */
export interface WebhookDeps extends Clock {
  db: PrismaClient;
  adminFor: (shopDomain: string) => Promise<AdminGraphql>;
}

export interface WebhookReply {
  status: number;
  body: Record<string, unknown>;
}

export async function handleMullaWebhook(
  deps: WebhookDeps,
  shopId: string,
  rawBody: string,
  headers: WebhookHeaders,
): Promise<WebhookReply> {
  const shop = await deps.db.shop.findUnique({ where: { id: shopId } });
  if (!shop || shop.uninstalledAt) return { status: 404, body: { error: "Unknown endpoint" } };

  let event: Event | null = null;
  let mode: Mode | null = null;
  for (const candidate of ["live", "test"] as const) {
    const secret = webhookSecretFor(shop, candidate);
    if (!secret) continue;
    try {
      event = Webhook.constructEvent(rawBody, headers, secret);
      mode = candidate;
      break;
    } catch (error) {
      if (!(error instanceof SignatureVerificationError)) throw error;
    }
  }
  if (!event || !mode) return { status: 400, body: { error: "Invalid signature" } };

  if (event.isTest()) return { status: 200, body: { received: true, test: true } };

  const update = chargeUpdateFromEvent(event);
  if (!update) return { status: 200, body: { received: true, ignored: event.type } };

  const result = await applyChargeUpdate(deps, shop.id, update, mode);
  if (result.outcome === "unknown_charge" || result.outcome === "mode_mismatch") {
    // Not ours (e.g. a charge from another integration on the same Mulla account): acknowledge.
    return { status: 200, body: { received: true, ignored: result.outcome } };
  }

  try {
    await syncOrder({ ...deps, admin: await deps.adminFor(shop.domain) }, result.payment);
  } catch (error) {
    console.error(`[mulla] Could not update Shopify order ${result.payment.orderName} for ${shop.domain}:`, error);

    return { status: 500, body: { error: "Could not update the order yet; will retry" } };
  }

  return { status: 200, body: { received: true, status: result.payment.status } };
}
