import "@shopify/ui-extensions/preact";
import { render } from "preact";

import { PayBlock } from "./PayBlock";
import { payUrl } from "./pay-url";

export default function extension() {
  render(<ThankYou />, document.body);
}

/**
 * Thank-you page. Shows the Pay button when the buyer chose a manual payment method and the order
 * is in RWF. Shopify doesn't tell extensions which manual method was picked, so the app's pay page
 * checks it was the Mobile Money one.
 */
function ThankYou() {
  const confirmation = shopify.orderConfirmation.value;
  const total = shopify.cost.totalAmount.value;
  const manual = shopify.selectedPaymentOptions.value.some((option) => option.type === "manualPayment");
  if (!confirmation || !manual || total?.currencyCode !== "RWF") return null;

  const url = payUrl(shopify.shop.storefrontUrl, confirmation.order.id, confirmation.number);
  if (!url) return null;

  const t = shopify.i18n.translate;
  const amount = shopify.i18n.formatCurrency(total.amount, { currency: "RWF" });

  return (
    <PayBlock
      url={url}
      heading={t("heading")}
      body={t("body", { amount })}
      button={t("button", { amount })}
      hint={t("hint")}
    />
  );
}
