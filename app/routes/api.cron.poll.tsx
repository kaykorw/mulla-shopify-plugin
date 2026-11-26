import type { ActionFunctionArgs } from "react-router";

import { safeEqual } from "../lib/crypto.server";
import { pollDuePayments } from "../lib/poller.server";
import { services } from "../lib/services.server";

/**
 * Fallback poller for missed webhooks. Call it every minute from any cron service:
 *   curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/cron/poll
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (secret.length < 16 || !safeEqual(given, secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const summary = await pollDuePayments(services);

  return Response.json(summary);
};

export const loader = async () => new Response(null, { status: 405 });
