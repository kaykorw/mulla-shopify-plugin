import prisma from "../db.server";
import { unauthenticated } from "../shopify.server";
import { defaultMullaClientFactory } from "./mulla.server";
import type { AdminGraphql } from "./orders.server";

/** Admin API access for a shop outside an embedded request (webhooks, poller), via its offline session. */
export async function adminForShop(shopDomain: string): Promise<AdminGraphql> {
  const { admin } = await unauthenticated.admin(shopDomain);

  return admin as unknown as AdminGraphql;
}

/** Production wiring for the lib functions; tests build their own. */
export const services = {
  db: prisma,
  mullaFactory: defaultMullaClientFactory,
  adminFor: adminForShop,
};

export function appUrl(): string {
  const url = process.env.SHOPIFY_APP_URL;
  if (!url) throw new Error("SHOPIFY_APP_URL is not set.");

  return url.replace(/\/+$/, "");
}
