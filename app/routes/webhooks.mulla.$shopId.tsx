import type { ActionFunctionArgs } from "react-router";

import { handleMullaWebhook } from "../lib/mulla-webhook.server";
import { services } from "../lib/services.server";

/** Mulla → this shop's webhook endpoint (registered from the settings page). */
export const action = async ({ request, params }: ActionFunctionArgs) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });

  // The signature covers the exact bytes Mulla sent: read the raw body, never re-serialise JSON.
  const rawBody = await request.text();
  const headers = Object.fromEntries(request.headers.entries());
  const reply = await handleMullaWebhook(services, params.shopId ?? "", rawBody, headers);

  return Response.json(reply.body, { status: reply.status });
};
