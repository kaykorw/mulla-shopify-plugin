import type { ActionFunctionArgs } from "react-router";

import db from "../db.server";
import { customerDataReport } from "../lib/shops.server";
import { authenticate } from "../shopify.server";

/**
 * Mandatory GDPR webhook. The app holds no names, emails or addresses; for the listed orders it
 * holds amounts, statuses, Mulla references and a masked phone number. This is logged so the
 * app operator can send it to the merchant (Shopify expects that within 30 days).
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload } = await authenticate.webhook(request);
  const orders = ((payload as { orders_requested?: (string | number)[] }).orders_requested ?? []).map(String);
  const records = await customerDataReport(db, shop, orders);

  console.log(`[gdpr] customers/data_request for ${shop}: ${records.length} payment record(s)`, JSON.stringify(records));

  return new Response();
};
