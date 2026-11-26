import { ApiError, ConnectionError } from "@mulla/nodejs";
import type { LoaderFunctionArgs } from "react-router";

import { safeEqual } from "../lib/crypto.server";
import { handoffPage, messagePage } from "../lib/customer-page.server";
import { fetchOrder, numericOrderId, type AdminGraphql } from "../lib/orders.server";
import { checkOrderPayable, PayError, startPayment, type PayErrorCode } from "../lib/payments.server";
import { services } from "../lib/services.server";
import { authenticate } from "../shopify.server";

/**
 * Customer-facing pay link, served through the app proxy:
 *   https://<store>/apps/mulla/pay/<orderId>?c=<confirmation number>
 *
 * Shopify signs app proxy requests, so the shop is authentic. The amount, currency and status come
 * from the Admin API, never from the link. Shopify follows redirects on proxy responses itself,
 * so instead of a 302 this returns a small page that sends the browser to Mulla's hosted checkout.
 */
const MESSAGES: Record<PayErrorCode | "error", { title: string; body: string }> = {
  order_not_found: {
    title: "Order not found",
    body: "This payment link is not valid. Open your order from the confirmation email and try again.",
  },
  order_cancelled: { title: "Order cancelled", body: "This order was cancelled, so there is nothing to pay." },
  already_paid: { title: "Already paid", body: "This order is already paid. Thank you!" },
  not_payable: { title: "Nothing to pay", body: "This order can't be paid online right now. Please contact the store." },
  wrong_gateway: {
    title: "Different payment method",
    body: "This order was placed with another payment method. Please contact the store if you'd like to pay with Mobile Money.",
  },
  unsupported_currency: {
    title: "Currency not supported",
    body: "Mobile Money payments are only available for orders in Rwandan francs (RWF).",
  },
  amount_too_small: { title: "Amount too small", body: "The amount due is below the Mobile Money minimum of RWF 10." },
  not_configured: {
    title: "Mobile Money unavailable",
    body: "The store hasn't finished setting up Mobile Money payments. Please contact the store.",
  },
  error: {
    title: "Something went wrong",
    body: "We couldn't start the payment. Please wait a moment and try again.",
  },
};

function errorPage(code: PayErrorCode | "error", backUrl: string | null, status: number): Response {
  const m = MESSAGES[code];

  return messagePage({ title: m.title, body: m.body, backUrl, status });
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session, admin } = await authenticate.public.appProxy(request);
  const url = new URL(request.url);

  const orderId = numericOrderId(params.orderId);
  if (!session || !admin) return errorPage("not_configured", null, 503);
  if (!orderId) return errorPage("order_not_found", null, 404);

  const shop = await services.db.shop.findUnique({ where: { domain: session.shop } });
  if (!shop || shop.uninstalledAt) return errorPage("not_configured", null, 503);

  const order = await fetchOrder(admin as unknown as AdminGraphql, orderId);
  const problem = checkOrderPayable(order, {
    gatewayName: shop.gatewayName,
    confirmation: url.searchParams.get("c"),
    safeEqual,
  });
  // Only link back to the order when the buyer proved they own it.
  const backUrl = problem === "order_not_found" ? null : (order?.statusPageUrl ?? null);
  if (problem) return errorPage(problem, backUrl, problem === "order_not_found" ? 404 : 409);

  try {
    const started = await startPayment(services, shop, order!);

    return handoffPage(started.checkoutUrl);
  } catch (error) {
    if (error instanceof PayError) return errorPage(error.code, backUrl, 409);
    const detail = error instanceof ApiError ? `${error.statusCode} ${error.errorCode ?? ""}` : "";
    console.error(`[mulla] Could not start payment for ${shop.domain} order ${orderId}: ${detail}`, error);

    return errorPage("error", backUrl, error instanceof ConnectionError ? 503 : 502);
  }
};
