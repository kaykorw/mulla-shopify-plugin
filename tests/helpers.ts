import { FakeTransport } from "@mulla/nodejs/testing";
import { PrismaClient, type Shop } from "@prisma/client";

import { encrypt } from "../app/lib/crypto.server";
import { createMullaClientFactory, type MullaClientFactory } from "../app/lib/mulla.server";
import type { AdminGraphql } from "../app/lib/orders.server";

export const db = new PrismaClient();

export const TEST_KEY = "sk_test_a1b2c3_abcdefghijklmnopqrstuvwxyz";
export const LIVE_KEY = "sk_live_a1b2c3_abcdefghijklmnopqrstuvwxyz";
export const TEST_SECRET = "whsec_test_0123456789abcdef";
export const LIVE_SECRET = "whsec_live_0123456789abcdef";

export async function resetDb(): Promise<void> {
  await db.mullaPayment.deleteMany();
  await db.shop.deleteMany();
  await db.session.deleteMany();
}

export async function createShop(data: Partial<Shop> = {}): Promise<Shop> {
  return db.shop.create({
    data: {
      domain: "demo.myshopify.com",
      testKeyEnc: encrypt(TEST_KEY),
      testWebhookSecret: encrypt(TEST_SECRET),
      ...data,
    },
  });
}

/** A Mulla client factory backed by one FakeTransport, recording which keys were used. */
export function fakeMulla(): { transport: FakeTransport; factory: MullaClientFactory; keys: string[] } {
  const transport = new FakeTransport();
  const keys: string[] = [];
  const inner = createMullaClientFactory({ transport, sleep: async () => {}, max_retries: 0 });

  return {
    transport,
    keys,
    factory: (key, mode) => {
      keys.push(key);

      return inner(key, mode);
    },
  };
}

export function checkoutSession(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "cs_1",
    charge: "chg_1",
    reference: "CHG20261125AAAA",
    amount: 25000,
    currency: "RWF",
    status: "PENDING",
    checkout_url: "https://pay.mulla.app/c/cs_1?token=t",
    token: "t",
    expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    ...overrides,
  };
}

export function charge(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "chg_1",
    reference: "CHG20261125AAAA",
    amount: 25000,
    currency: "RWF",
    status: "SUCCESSFUL",
    provider: "MTN_RW",
    phone_number: "0788123456",
    ...overrides,
  };
}

export interface FakeOrder {
  id: string;
  name: string;
  confirmationNumber: string | null;
  displayFinancialStatus: string;
  cancelledAt: string | null;
  paymentGatewayNames: string[];
  currencyCode: string;
  outstanding: number;
  note: string | null;
  tags: string[];
}

export function fakeOrder(overrides: Partial<FakeOrder> = {}): FakeOrder {
  return {
    id: "1001",
    name: "#1001",
    confirmationNumber: "XPAV284CT",
    displayFinancialStatus: "PENDING",
    cancelledAt: null,
    paymentGatewayNames: ["Mobile Money (MTN / Airtel)"],
    currencyCode: "RWF",
    outstanding: 25000,
    note: null,
    tags: [],
    ...overrides,
  };
}

/** In-memory stand-in for Shopify's Admin GraphQL, understanding the four operations the app sends. */
export class FakeAdmin implements AdminGraphql {
  readonly orders = new Map<string, FakeOrder>();
  readonly calls: { operation: string; variables: Record<string, unknown> }[] = [];
  /** Operations that fail with a GraphQL error the next time they run. */
  readonly failNext = new Set<string>();

  constructor(...orders: FakeOrder[]) {
    for (const order of orders) this.orders.set(order.id, order);
  }

  async graphql(query: string, options: { variables?: Record<string, unknown> } = {}): Promise<Response> {
    const operation = /(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? "unknown";
    const variables = options.variables ?? {};
    this.calls.push({ operation, variables });
    if (this.failNext.delete(operation)) {
      return Response.json({ errors: [{ message: `${operation} failed (test)` }] });
    }

    const idOf = (gid: unknown) => String(gid).split("/").pop()!;
    switch (operation) {
      case "MullaOrder": {
        const o = this.orders.get(idOf(variables.id));

        return Response.json({ data: { order: o ? this.toGraphql(o) : null } });
      }
      case "MullaMarkPaid": {
        const o = this.orders.get(idOf((variables.input as { id: string }).id))!;
        if (o.displayFinancialStatus === "PAID") {
          return Response.json({ data: { orderMarkAsPaid: { order: null, userErrors: [{ message: "Order is already paid" }] } } });
        }
        o.displayFinancialStatus = "PAID";
        o.outstanding = 0;

        return Response.json({ data: { orderMarkAsPaid: { order: { id: o.id }, userErrors: [] } } });
      }
      case "MullaTagsAdd": {
        const o = this.orders.get(idOf(variables.id))!;
        o.tags = [...new Set([...o.tags, ...(variables.tags as string[])])];

        return Response.json({ data: { tagsAdd: { userErrors: [] } } });
      }
      case "MullaOrderNote": {
        const input = variables.input as { id: string; note: string };
        this.orders.get(idOf(input.id))!.note = input.note;

        return Response.json({ data: { orderUpdate: { order: { id: input.id }, userErrors: [] } } });
      }
      default:
        throw new Error(`FakeAdmin does not know ${operation}`);
    }
  }

  count(operation: string): number {
    return this.calls.filter((c) => c.operation === operation).length;
  }

  private toGraphql(o: FakeOrder) {
    return {
      id: `gid://shopify/Order/${o.id}`,
      legacyResourceId: o.id,
      name: o.name,
      confirmationNumber: o.confirmationNumber,
      displayFinancialStatus: o.displayFinancialStatus,
      cancelledAt: o.cancelledAt,
      paymentGatewayNames: o.paymentGatewayNames,
      currencyCode: o.currencyCode,
      totalOutstandingSet: { shopMoney: { amount: String(o.outstanding), currencyCode: o.currencyCode } },
      statusPageUrl: `https://demo.myshopify.com/12345/orders/abc${o.id}/authenticate?key=k`,
      note: o.note,
      tags: o.tags,
      test: false,
    };
  }
}
