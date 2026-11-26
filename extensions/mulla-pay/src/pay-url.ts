/**
 * The customer's pay link goes through the store's app proxy (shopify.app.toml → [app_proxy]),
 * so the extension needs no app URL and no network access:
 *   https://<store>/apps/mulla/pay/<numeric order id>?c=<confirmation number>
 * The app re-checks everything (status, payment method, amount) before starting a payment.
 */
export function payUrl(storefrontUrl: string | undefined, orderGid: string | undefined, confirmation: string | undefined): string | null {
  if (!storefrontUrl || !orderGid || !confirmation) return null;
  const id = /\/(\d+)$/.exec(orderGid)?.[1];
  if (!id) return null;
  const base = storefrontUrl.replace(/\/+$/, "");

  return `${base}/apps/mulla/pay/${id}?c=${encodeURIComponent(confirmation)}`;
}
