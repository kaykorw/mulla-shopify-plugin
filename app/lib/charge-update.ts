import { ChargeStatus, type Charge, type Event } from "@mulla/nodejs";

/**
 * A charge's latest known state, whether it came from a webhook or from polling the API.
 * Same shape as ChargeUpdate in the WordPress plugin, so both integrations reason the same way.
 */
export interface ChargeUpdate {
  chargeId: string;
  status: ChargeStatus;
  amount: number | null;
  currency: string | null;
  reference: string | null;
  transactionId: string | null;
  source: "webhook" | "api";
  failureMessage: string | null;
  phoneNumber: string | null;
  provider: string | null;
}

const STATUSES = new Set<string>(Object.values(ChargeStatus));

function toStatus(value: string | null): ChargeStatus | null {
  return value !== null && STATUSES.has(value) ? (value as ChargeStatus) : null;
}

/** Null when the event is not about a charge or carries no usable status. */
export function chargeUpdateFromEvent(event: Event): ChargeUpdate | null {
  if (!event.isCharge()) return null;
  const chargeId = event.objectId();
  const status = toStatus(event.status());
  if (chargeId === null || status === null) return null;

  const data = event.data as Record<string, unknown>;

  return {
    chargeId,
    status,
    amount: event.amount(),
    currency: event.currency(),
    reference: event.reference(),
    transactionId: event.transactionId(),
    source: "webhook",
    failureMessage: typeof data.failure_message === "string" ? data.failure_message : null,
    phoneNumber: typeof data.phone_number === "string" ? data.phone_number : null,
    provider: typeof data.provider === "string" ? data.provider : null,
  };
}

export function chargeUpdateFromCharge(charge: Charge): ChargeUpdate | null {
  if (charge.status === null || charge.id === "") return null;

  return {
    chargeId: charge.id,
    status: charge.status,
    amount: charge.amount,
    currency: charge.currency,
    reference: charge.reference,
    transactionId: null,
    source: "api",
    failureMessage: charge.failureMessage,
    phoneNumber: charge.phoneNumber,
    provider: charge.provider,
  };
}

export function isFinalStatus(status: string): boolean {
  return status !== ChargeStatus.PENDING;
}

/** "0788123456" → "078****456": enough for the merchant to recognise, not a full number in order notes. */
export function maskPhone(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return "****";

  return `${digits.slice(0, 3)}****${digits.slice(-3)}`;
}
