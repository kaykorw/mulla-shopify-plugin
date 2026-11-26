import "@shopify/ui-extensions/preact";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

import { PayBlock } from "./PayBlock";
import { payUrl } from "./pay-url";

export default async function extension() {
  render(<OrderStatus />, document.body);
}

const PAYABLE = new Set(["PENDING", "PARTIALLY_PAID"]);

const ORDER_QUERY = `query MullaOrderPayment($id: ID!) {
  order(id: $id) { financialStatus }
}`;

/**
 * Order status page (customer accounts), where the confirmation email's order link lands. Asks the
 * Customer Account API whether the order still needs paying; shows nothing if that fails.
 */
function OrderStatus() {
  const order = shopify.order.value;
  const total = shopify.cost.totalAmount.value;
  const [payable, setPayable] = useState(false);

  useEffect(() => {
    if (!order?.id || order.cancelledAt) return;
    let active = true;
    shopify
      .query<{ order: { financialStatus: string | null } | null }>(ORDER_QUERY, { variables: { id: order.id } })
      .then((result) => {
        if (active) setPayable(PAYABLE.has(result.data?.order?.financialStatus ?? ""));
      })
      .catch(() => {
        if (active) setPayable(false);
      });

    return () => {
      active = false;
    };
  }, [order?.id, order?.cancelledAt]);

  if (!order || order.cancelledAt || !payable || total?.currencyCode !== "RWF") return null;

  const url = payUrl(shopify.shop.storefrontUrl, order.id, order.confirmationNumber);
  if (!url) return null;

  const t = shopify.i18n.translate;
  const amount = shopify.i18n.formatCurrency(total.amount, { currency: "RWF" });

  return (
    <PayBlock
      url={url}
      heading={t("heading")}
      body={t("body_order_status", { amount })}
      button={t("button", { amount })}
      hint={t("hint")}
    />
  );
}
