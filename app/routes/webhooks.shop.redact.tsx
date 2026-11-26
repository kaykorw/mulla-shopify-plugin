import type { ActionFunctionArgs } from "react-router";

import db from "../db.server";
import { redactShop } from "../lib/shops.server";
import { authenticate } from "../shopify.server";

/** Mandatory GDPR webhook, sent 48 hours after uninstall: delete everything about the shop. */
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop } = await authenticate.webhook(request);
  await redactShop(db, shop);

  console.log(`[gdpr] shop/redact: deleted all data for ${shop}`);

  return new Response();
};
