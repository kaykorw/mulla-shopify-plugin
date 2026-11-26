/**
 * The few Admin GraphQL calls the app makes on orders. Only order fields are read: no customer
 * fields, so the app needs protected customer data level 1 only (see docs/app-store.md).
 * Not `statusPageUrl` either: Shopify treats it as level 2 data (the page shows the customer's
 * details) and denies it without that approval.
 */

/** What `admin.graphql` from @shopify/shopify-app-react-router looks like; tests pass a fake. */
export interface AdminGraphql {
  graphql(query: string, options?: { variables?: Record<string, unknown> }): Promise<Response>;
}

export interface ShopifyOrder {
  /** Admin GID, gid://shopify/Order/123. */
  gid: string;
  /** Numeric id as a string, "123". */
  id: string;
  name: string;
  confirmationNumber: string | null;
  displayFinancialStatus: string | null;
  cancelledAt: string | null;
  paymentGatewayNames: string[];
  currencyCode: string;
  outstanding: { amount: number; currencyCode: string };
  note: string | null;
  tags: string[];
  test: boolean;
}

export class ShopifyAdminError extends Error {
  constructor(message: string, readonly details: unknown = null) {
    super(message);
  }
}

/** Accepts 123, "123", gid://shopify/Order/123 or gid://shopify/OrderIdentity/123; null for anything else. */
export function numericOrderId(value: unknown): string | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  const match = /^(?:gid:\/\/shopify\/Order(?:Identity)?\/)?(\d{1,20})$/.exec(text);

  return match ? match[1] : null;
}

export function orderGid(id: string): string {
  return `gid://shopify/Order/${id}`;
}

const ORDER_QUERY = `#graphql
  query MullaOrder($id: ID!) {
    order(id: $id) {
      id
      legacyResourceId
      name
      confirmationNumber
      displayFinancialStatus
      cancelledAt
      paymentGatewayNames
      currencyCode
      totalOutstandingSet { shopMoney { amount currencyCode } }
      note
      tags
      test
    }
  }`;

const MARK_PAID_MUTATION = `#graphql
  mutation MullaMarkPaid($input: OrderMarkAsPaidInput!) {
    orderMarkAsPaid(input: $input) {
      order { id displayFinancialStatus }
      userErrors { field message }
    }
  }`;

const TAGS_ADD_MUTATION = `#graphql
  mutation MullaTagsAdd($id: ID!, $tags: [String!]!) {
    tagsAdd(id: $id, tags: $tags) {
      userErrors { field message }
    }
  }`;

const NOTE_MUTATION = `#graphql
  mutation MullaOrderNote($input: OrderInput!) {
    orderUpdate(input: $input) {
      order { id }
      userErrors { field message }
    }
  }`;

async function run<T>(admin: AdminGraphql, query: string, variables: Record<string, unknown>): Promise<T> {
  const response = await admin.graphql(query, { variables });
  const body = (await response.json()) as { data?: T; errors?: unknown };
  if (body.errors) {
    const messages = Array.isArray(body.errors)
      ? body.errors.map((e: { message?: string }) => e?.message).filter(Boolean).join("; ")
      : "";
    throw new ShopifyAdminError(`Shopify Admin API returned errors${messages ? `: ${messages}` : "."}`, body.errors);
  }
  if (!body.data) {
    throw new ShopifyAdminError("Shopify Admin API returned no data.");
  }

  return body.data;
}

function assertNoUserErrors(operation: string, userErrors: { message: string }[] | undefined): void {
  if (userErrors && userErrors.length > 0) {
    throw new ShopifyAdminError(`${operation} failed: ${userErrors.map((e) => e.message).join("; ")}`, userErrors);
  }
}

interface RawOrder {
  id: string;
  legacyResourceId: string;
  name: string;
  confirmationNumber: string | null;
  displayFinancialStatus: string | null;
  cancelledAt: string | null;
  paymentGatewayNames: string[];
  currencyCode: string;
  totalOutstandingSet: { shopMoney: { amount: string; currencyCode: string } };
  note: string | null;
  tags: string[];
  test: boolean;
}

export async function fetchOrder(admin: AdminGraphql, id: string): Promise<ShopifyOrder | null> {
  const data = await run<{ order: RawOrder | null }>(admin, ORDER_QUERY, { id: orderGid(id) });
  const o = data.order;
  if (!o) return null;

  return {
    gid: o.id,
    id: String(o.legacyResourceId),
    name: o.name,
    confirmationNumber: o.confirmationNumber,
    displayFinancialStatus: o.displayFinancialStatus,
    cancelledAt: o.cancelledAt,
    paymentGatewayNames: o.paymentGatewayNames ?? [],
    currencyCode: o.currencyCode,
    outstanding: {
      amount: Number(o.totalOutstandingSet.shopMoney.amount),
      currencyCode: o.totalOutstandingSet.shopMoney.currencyCode,
    },
    note: o.note,
    tags: o.tags ?? [],
    test: o.test,
  };
}

export async function markOrderAsPaid(admin: AdminGraphql, gid: string): Promise<void> {
  const data = await run<{ orderMarkAsPaid: { userErrors: { message: string }[] } }>(admin, MARK_PAID_MUTATION, {
    input: { id: gid },
  });
  assertNoUserErrors("orderMarkAsPaid", data.orderMarkAsPaid.userErrors);
}

export async function addOrderTags(admin: AdminGraphql, gid: string, tags: string[]): Promise<void> {
  const data = await run<{ tagsAdd: { userErrors: { message: string }[] } }>(admin, TAGS_ADD_MUTATION, {
    id: gid,
    tags,
  });
  assertNoUserErrors("tagsAdd", data.tagsAdd.userErrors);
}

/** Appends a line to the order note, keeping what the merchant wrote. Skips lines already present. */
export async function appendOrderNote(admin: AdminGraphql, order: ShopifyOrder, line: string): Promise<void> {
  const current = order.note ?? "";
  if (current.includes(line)) return;
  const note = current.trim() === "" ? line : `${current.trimEnd()}\n${line}`;
  const data = await run<{ orderUpdate: { userErrors: { message: string }[] } }>(admin, NOTE_MUTATION, {
    input: { id: order.gid, note },
  });
  assertNoUserErrors("orderUpdate", data.orderUpdate.userErrors);
}

const SETUP_QUERY = `#graphql
  query MullaSetupFacts {
    shop { currencyCode }
    orders(first: 25, sortKey: CREATED_AT, reverse: true) { nodes { paymentGatewayNames } }
  }`;

/** What the setup checklist reads from Shopify: the store currency and recent orders' payment methods. */
export interface SetupFacts {
  currencyCode: string;
  recentGatewayNames: string[];
}

export async function fetchSetupFacts(admin: AdminGraphql): Promise<SetupFacts> {
  const data = await run<{
    shop: { currencyCode: string };
    orders: { nodes: { paymentGatewayNames: string[] | null }[] };
  }>(admin, SETUP_QUERY, {});

  return {
    currencyCode: data.shop.currencyCode,
    recentGatewayNames: data.orders.nodes.flatMap((o) => o.paymentGatewayNames ?? []),
  };
}
