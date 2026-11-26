import type { ActionFunctionArgs } from "react-router";

import db from "../db.server";
import { numericOrderId } from "../lib/orders.server";
import { PaymentStatus } from "../lib/payments.server";
import { authenticate } from "../shopify.server";

/**
 * Stops offering/polling pending Mobile Money payments for a cancelled order. If the customer
 * approves a prompt anyway, the webhook still records it and flags the order for review.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const orderId = numericOrderId((payload as { id?: unknown }).id);
  if (!orderId) return new Response();

  await db.mullaPayment.updateMany({
    where: { shop: { domain: shop }, orderId, status: PaymentStatus.PENDING },
    // Keep polling: a prompt already sent can still be approved, and that must be recorded.
    data: { status: PaymentStatus.CANCELLED, orderSynced: true },
  });

  return new Response();
};
