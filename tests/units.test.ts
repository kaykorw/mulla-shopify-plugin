import { readFileSync } from "node:fs";

import { Charge, Webhook } from "@mulla/nodejs";
import { describe, expect, it } from "vitest";

import { chargeUpdateFromCharge, chargeUpdateFromEvent, maskPhone } from "../app/lib/charge-update";
import { decrypt, encrypt, parseEncryptionKey, safeEqual } from "../app/lib/crypto.server";
import { escapeHtml, handoffPage, messagePage } from "../app/lib/customer-page.server";
import { keyMatchesMode, maskKey } from "../app/lib/mulla.server";
import { numericOrderId } from "../app/lib/orders.server";
import { payLinkPath } from "../app/lib/payments.server";

const vector = JSON.parse(readFileSync(new URL("./fixtures/webhooks/charge_success.json", import.meta.url), "utf8"));

describe("crypto", () => {
  it("round-trips and produces a different ciphertext each time", () => {
    const a = encrypt("sk_test_secret");
    const b = encrypt("sk_test_secret");
    expect(a).not.toBe(b);
    expect(a).not.toContain("sk_test");
    expect(decrypt(a)).toBe("sk_test_secret");
  });

  it("rejects tampered values and wrong keys", () => {
    const token = encrypt("hello");
    const parts = token.split(".");
    parts[3] = Buffer.from("jello").toString("base64url");
    expect(() => decrypt(parts.join("."))).toThrow();
    expect(() => decrypt(token, Buffer.alloc(32, 1))).toThrow();
  });

  it("parses hex and base64 keys and explains a missing one", () => {
    expect(parseEncryptionKey("ab".repeat(32))).toHaveLength(32);
    expect(parseEncryptionKey(Buffer.alloc(32, 7).toString("base64"))).toHaveLength(32);
    expect(() => parseEncryptionKey("")).toThrow(/APP_ENCRYPTION_KEY is not set/);
    expect(() => parseEncryptionKey("short")).toThrow(/32 bytes/);
  });

  it("compares in constant time", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("charge updates", () => {
  it("reads the shared signed webhook vector", () => {
    const event = Webhook.constructEvent(vector.body, { "x-webhook-signature": vector.v1_signature }, vector.secret);
    const update = chargeUpdateFromEvent(event);
    expect(update).toMatchObject({
      chargeId: "9b2e5c1a-7d4f-4a3b-8c6e-1f2a3b4c5d6e",
      status: "SUCCESSFUL",
      amount: 5000,
      currency: "RWF",
      reference: "CHG20261116ABCD",
      transactionId: "e7d6c5b4-a3b2-4c1d-9e8f-7a6b5c4d3e2f",
      source: "webhook",
    });
  });

  it("builds updates from a retrieved charge", () => {
    const update = chargeUpdateFromCharge(
      new Charge({ id: "chg_9", status: "FAILED", amount: 100, failure_message: "Insufficient funds", phone_number: "0788123456", provider: "MTN_RW" }),
    );
    expect(update).toMatchObject({ chargeId: "chg_9", status: "FAILED", failureMessage: "Insufficient funds", source: "api" });
    expect(chargeUpdateFromCharge(new Charge({ id: "chg_9" }))).toBeNull();
  });

  it("masks phone numbers", () => {
    expect(maskPhone("0788123456")).toBe("078****456");
    expect(maskPhone("+250 788 123 456")).toBe("250****456");
    expect(maskPhone(null)).toBeNull();
  });
});

describe("helpers", () => {
  it("accepts only order ids it can trust", () => {
    expect(numericOrderId("123")).toBe("123");
    expect(numericOrderId(123)).toBe("123");
    expect(numericOrderId("gid://shopify/Order/123")).toBe("123");
    expect(numericOrderId("gid://shopify/OrderIdentity/123")).toBe("123");
    expect(numericOrderId("gid://shopify/Product/123")).toBeNull();
    expect(numericOrderId("12;DROP")).toBeNull();
    expect(numericOrderId(undefined)).toBeNull();
  });

  it("checks key prefixes and masks keys", () => {
    expect(keyMatchesMode("sk_test_abc", "test")).toBe(true);
    expect(keyMatchesMode("sk_test_abc", "live")).toBe(false);
    expect(maskKey("sk_live_1234567890abcd")).toBe("sk_live_…abcd");
  });
});

describe("customer pages", () => {
  it("escapes everything it prints", async () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    const html = await messagePage({ title: "<b>", body: "x", action: { label: "<i>", href: 'https://s/"onload' }, status: 200 }).text();
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<i>");
    expect(html).toContain("&quot;onload");
  });

  it("adds a refresh only when asked", async () => {
    expect(await messagePage({ title: "t", body: "b", status: 200, refreshSeconds: 10 }).text()).toContain('content="10"');
    expect(await messagePage({ title: "t", body: "b", status: 200 }).text()).not.toContain('http-equiv="refresh"');
  });

  it("builds pay links on the storefront path, with the return marker", () => {
    expect(payLinkPath("1001", "ABC 1")).toBe("/apps/mulla/pay/1001?c=ABC+1");
    expect(payLinkPath("1001", "X&Y", "done")).toBe("/apps/mulla/pay/1001?c=X%26Y&r=done");
  });

  it("hands off only to https checkout URLs", async () => {
    const response = handoffPage("https://pay.mulla.app/c/1?token=a&b=</script>");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain('http-equiv="refresh"');
    expect(html).not.toContain("</script>\"");
    expect(() => handoffPage("http://evil.example/")).toThrow(/non-https/);
    expect(() => handoffPage("javascript:alert(1)")).toThrow();
  });
});
