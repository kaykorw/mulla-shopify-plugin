import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { providerLabel, type Provider } from "@mulla/nodejs";

import { services } from "../lib/services.server";
import { ensureShop } from "../lib/shops.server";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = await ensureShop(services.db, session.shop);
  const payments = await services.db.mullaPayment.findMany({
    where: { shopId: shop.id },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: {
      id: true,
      orderId: true,
      orderName: true,
      attempt: true,
      amount: true,
      status: true,
      mode: true,
      reference: true,
      provider: true,
      payer: true,
      syncError: true,
      createdAt: true,
    },
  });

  return {
    payments: payments.map((p) => ({
      ...p,
      provider: p.provider ? (providerLabel(p.provider as Provider) ?? p.provider) : null,
      createdAt: p.createdAt.toISOString(),
    })),
  };
};

const TONES: Record<string, "success" | "critical" | "neutral" | "info"> = {
  SUCCESSFUL: "success",
  FAILED: "critical",
  EXPIRED: "neutral",
  CANCELLED: "neutral",
  PENDING: "info",
};

export default function Payments() {
  const { payments } = useLoaderData<typeof loader>();

  return (
    <s-page heading="Mobile Money payments">
      <s-section padding="none">
        {payments.length === 0 ? (
          <s-box padding="base">
            <s-paragraph>No payments yet. They show up here as soon as a customer starts paying an order.</s-paragraph>
          </s-box>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header listSlot="primary">Order</s-table-header>
              <s-table-header listSlot="inline">Status</s-table-header>
              <s-table-header format="numeric">Amount</s-table-header>
              <s-table-header>Paid with</s-table-header>
              <s-table-header>Reference</s-table-header>
              <s-table-header>Started</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {payments.map((p) => (
                <s-table-row key={p.id}>
                  <s-table-cell>
                    <s-link href={`shopify://admin/orders/${p.orderId}`}>{p.orderName}</s-link>
                    {p.attempt > 1 ? ` (attempt ${p.attempt})` : ""}
                  </s-table-cell>
                  <s-table-cell>
                    <s-stack direction="inline" gap="small-200">
                      <s-badge tone={TONES[p.status] ?? "neutral"}>{p.status.toLowerCase()}</s-badge>
                      {p.mode === "test" && <s-badge>test</s-badge>}
                      {p.syncError && <s-badge tone="warning">order not updated</s-badge>}
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>RWF {p.amount.toLocaleString("en-US")}</s-table-cell>
                  <s-table-cell>{[p.provider, p.payer].filter(Boolean).join(" ") || "—"}</s-table-cell>
                  <s-table-cell>{p.reference ?? "—"}</s-table-cell>
                  <s-table-cell>{new Date(p.createdAt).toLocaleString()}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => boundary.headers(headersArgs);
