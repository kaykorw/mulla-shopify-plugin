import type { ActionFunctionArgs } from "react-router";

import db from "../db.server";
import { redactCustomerOrders } from "../lib/shops.server";
import { authenticate } from "../shopify.server";

/** Mandatory GDPR webhook: delete the payment records for the customer's orders. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const orders = (payload as { orders_to_redact?: (string | number)[] }).orders_to_redact ?? [];
  const deleted = await redactCustomerOrders(db, shop, orders);

  console.log(`[gdpr] customers/redact for ${shop}: deleted ${deleted} payment record(s)`);

  return new Response();
};
