import type { ActionFunctionArgs } from "react-router";

import db from "../db.server";
import { forgetShopSecrets } from "../lib/shops.server";
import { authenticate } from "../shopify.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, session, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhooks can arrive more than once, and after the sessions were already deleted.
  if (session) {
    await db.session.deleteMany({ where: { shop } });
  }
  // Keys and webhook secrets go now; payment history stays until shop/redact (48 hours later).
  await forgetShopSecrets(db, shop);

  return new Response();
};
