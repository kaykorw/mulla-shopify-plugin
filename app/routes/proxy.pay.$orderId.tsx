import { ApiError, ConnectionError } from "@mulla/nodejs";
import type { LoaderFunctionArgs } from "react-router";

import { safeEqual } from "../lib/crypto.server";
import { handoffPage, messagePage, type PageAction } from "../lib/customer-page.server";
import { fetchOrder, numericOrderId, type AdminGraphql } from "../lib/orders.server";
import {
  checkOrderPayable,
  PayError,
  payLinkPath,
  PaymentStatus,
  startPayment,
  type PayErrorCode,
} from "../lib/payments.server";
import { refreshPayment } from "../lib/poller.server";
import { services } from "../lib/services.server";
import { authenticate } from "../shopify.server";

/**
 * Customer-facing pay link, served through the app proxy:
 *   https://<store>/apps/mulla/pay/<orderId>?c=<confirmation number>
 *
 * Shopify signs app proxy requests, so the shop is authentic. The amount, currency and status come
 * from the Admin API, never from the link. Shopify follows redirects on proxy responses itself,
 * so instead of a 302 this returns a small page that sends the browser to Mulla's hosted checkout.
 *
 * Mulla's checkout sends the customer back here with `r=done` or `r=cancel`. Those visits show the
 * outcome and never start a new payment by themselves.
 *
 * Customer pages are always sent with status 200: Shopify's app proxy replaces error responses with
 * its own "There was an error in the third-party application" page, which tells the customer nothing.
 * The reason is logged instead.
 */
type PageKey = PayErrorCode | "error" | "confirming" | "received" | "not_completed" | "cancelled";

const MESSAGES: Record<PageKey, { title: string; body: string }> = {
  order_not_found: {
    title: "Order not found",
    body: "This payment link is not valid. Open your order from the confirmation email and try again.",
  },
  order_cancelled: { title: "Order cancelled", body: "This order was cancelled, so there is nothing to pay." },
  already_paid: { title: "Already paid", body: "This order is already paid. Thank you!" },
  not_payable: { title: "Nothing to pay", body: "This order can't be paid online right now. Please contact the store." },
  wrong_gateway: {
    title: "Different payment method",
    body: "This order was placed with another payment method. Please contact the store if you'd like to pay with Mulla.",
  },
  unsupported_currency: {
    title: "Currency not supported",
    body: "Mulla payments are only available for orders in Rwandan francs (RWF).",
  },
  amount_too_small: { title: "Amount too small", body: "The amount due is below the minimum of RWF 10." },
  not_configured: {
    title: "Mulla payments unavailable",
    body: "The store hasn't finished setting up Mulla payments. Please contact the store.",
  },
  error: {
    title: "Something went wrong",
    body: "We couldn't start the payment. Please wait a moment and try again.",
  },
  received: { title: "Payment received", body: "Thank you! Your order is paid. You'll get a confirmation by email." },
  confirming: {
    title: "Confirming your payment",
    body: "Thanks! We're waiting for your payment to be confirmed. This usually takes less than a minute, and this page updates by itself.",
  },
  not_completed: {
    title: "Payment not completed",
    body: "Your payment didn't go through, and no money was taken. You can try again.",
  },
  cancelled: { title: "Payment cancelled", body: "No money was taken. You can try again whenever you're ready." },
};

const STORE_HOME: PageAction = { label: "Back to the store", href: "/" };

function show(
  key: PageKey,
  options: { action?: PageAction | null; refreshSeconds?: number; detail?: string } = {},
): Response {
  const m = MESSAGES[key];
  // During development only, show the cause on the page itself to save a trip to the server log.
  const body = options.detail && process.env.NODE_ENV !== "production" ? `${m.body} [dev: ${options.detail}]` : m.body;

  return messagePage({
    title: m.title,
    body,
    action: options.action === undefined ? STORE_HOME : options.action,
    refreshSeconds: options.refreshSeconds,
    status: 200,
  });
}

function refused(code: PayErrorCode, shop: string, orderId: string | undefined, action?: PageAction | null): Response {
  console.warn(`[mulla] Pay link refused for ${shop} order ${orderId ?? "?"}: ${code}`);

  return show(code, { action });
}

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  // Throws a 400 for requests not signed by Shopify; those never come from a real storefront.
  const { session, admin } = await authenticate.public.appProxy(request);
  const url = new URL(request.url);
  const shopDomain = session?.shop ?? url.searchParams.get("shop") ?? "unknown shop";
  const returned = url.searchParams.get("r");

  const orderId = numericOrderId(params.orderId);
  // No offline session: the app isn't installed on this store (or was reinstalled and not opened yet).
  if (!session || !admin) return refused("not_configured", shopDomain, params.orderId);
  if (!orderId) return refused("order_not_found", shopDomain, params.orderId);

  let tryAgain: PageAction | null = null;
  try {
    const shop = await services.db.shop.findUnique({ where: { domain: session.shop } });
    // No Shop row: no Mulla key has been saved in Settings on this store yet.
    if (!shop || shop.uninstalledAt) return refused("not_configured", shopDomain, orderId);

    const order = await fetchOrder(admin as unknown as AdminGraphql, orderId);
    const problem = checkOrderPayable(order, {
      gatewayName: shop.gatewayName,
      confirmation: url.searchParams.get("c"),
      safeEqual,
    });
    if (problem === "order_not_found") return refused(problem, shopDomain, orderId, null);
    // From here on the visitor proved they own the order (right confirmation number).
    tryAgain = { label: "Try again", href: payLinkPath(orderId, order!.confirmationNumber!) };

    if (problem === "already_paid") return show(returned === "done" ? "received" : "already_paid");
    if (problem) return refused(problem, shopDomain, orderId);

    if (returned === "cancel") return show("cancelled", { action: tryAgain });
    if (returned === "done") {
      // Shopify still says unpaid: ask Mulla now rather than wait for the webhook or the poller.
      const row = await services.db.mullaPayment.findFirst({
        where: { shopId: shop.id, orderId },
        orderBy: { attempt: "desc" },
        include: { shop: true },
      });
      const latest =
        row && (row.status === PaymentStatus.PENDING || !row.orderSynced)
          ? await refreshPayment(services, row, admin as unknown as AdminGraphql)
          : row;
      if (latest?.status === PaymentStatus.SUCCESSFUL) return show("received");
      if (!latest || latest.status === PaymentStatus.PENDING) {
        // The browser's address is the storefront pay link, not this route's internal proxy URL.
        const again = payLinkPath(orderId, order!.confirmationNumber!, "done");

        return show("confirming", { action: { label: "Check again", href: again }, refreshSeconds: 10 });
      }

      return show("not_completed", { action: tryAgain });
    }

    const started = await startPayment(services, shop, order!);

    return handoffPage(started.checkoutUrl);
  } catch (error) {
    if (error instanceof PayError) return refused(error.code, shopDomain, orderId, tryAgain);
    const detail =
      error instanceof ApiError
        ? `Mulla ${error.statusCode} ${error.errorCode ?? ""}`
        : error instanceof ConnectionError
          ? "Mulla unreachable"
          : "";
    console.error(`[mulla] Could not start payment for ${shopDomain} order ${orderId}: ${detail}`, error);
    const message = error instanceof Error ? error.message : String(error);

    return show("error", { action: tryAgain ?? STORE_HOME, detail: `${detail} ${message}`.trim().slice(0, 300) });
  }
};
