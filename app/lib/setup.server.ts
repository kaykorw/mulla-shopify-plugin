import type { SetupFacts } from "./orders.server";
import { isMullaGateway, SUPPORTED_CURRENCY } from "./payments.server";

/**
 * The merchant's setup checklist. Every step is checked from real data, so the home page shows
 * what's actually left to do instead of a list to tick off by hand.
 */
export type StepId = "key" | "webhook" | "currency" | "method" | "block" | "test_payment" | "live";

export interface SetupStep {
  id: StepId;
  /** true: done; false: to do; null: couldn't check (Shopify didn't answer). */
  done: boolean | null;
  /** Optional steps don't count towards "ready to take payments". */
  optional: boolean;
}

export interface SetupInput {
  mode: "test" | "live";
  hasTestKey: boolean;
  hasLiveKey: boolean;
  /** Webhook registered for the current mode. */
  webhook: boolean;
  gatewayName: string;
  /** null when the Shopify query failed. */
  facts: SetupFacts | null;
  /** Payments ever started on this shop (a customer reached the pay page). */
  started: number;
  /** Successful test-mode payments. */
  testPaid: number;
}

export interface SetupSummary {
  steps: SetupStep[];
  doneCount: number;
  total: number;
  /** Everything needed for customers to pay is in place (optional steps aside). */
  ready: boolean;
}

export function setupSteps(input: SetupInput): SetupSummary {
  const hasKey = input.mode === "live" ? input.hasLiveKey : input.hasTestKey;
  const methodSeen = input.facts ? isMullaGateway(input.facts.recentGatewayNames, input.gatewayName) : null;

  const steps: SetupStep[] = [
    { id: "key", done: hasKey, optional: false },
    // Without it payments still settle through the poller, a minute or two later.
    { id: "webhook", done: hasKey && input.webhook, optional: true },
    { id: "currency", done: input.facts ? input.facts.currencyCode === SUPPORTED_CURRENCY : null, optional: false },
    // Seen on an order, or a payment already started (which needs the method).
    { id: "method", done: input.started > 0 || methodSeen === true ? true : methodSeen, optional: false },
    // Shopify has no API to read checkout editor blocks: a started payment proves the button works.
    { id: "block", done: input.started > 0, optional: false },
    { id: "test_payment", done: input.testPaid > 0, optional: false },
    { id: "live", done: input.mode === "live" && input.hasLiveKey, optional: false },
  ];
  const required = steps.filter((s) => !s.optional);
  const doneCount = steps.filter((s) => s.done === true).length;
  // "Ready" means customers can pay now, in whichever mode is on; going live is the last step.
  const ready = required.filter((s) => s.id !== "live" && s.id !== "test_payment").every((s) => s.done === true);

  return { steps, doneCount, total: steps.length, ready };
}
