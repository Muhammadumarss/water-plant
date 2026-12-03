import { ApiError, OutcomeUnknownError } from "@wp/api-client";

/**
 * Shared plain-English wording. Every host (staff web now, desktop later) uses these, so the same
 * action has the same word everywhere. Keep sentences short: say what happened, then what to do.
 */
export const NO_CONNECTION = "No connection to the server. Check the internet and try again.";

/** Plain words for known backend error codes. Falls back to the server message. */
const BY_CODE: Record<string, string> = {
  NETWORK_ERROR: NO_CONNECTION,
  UNAUTHENTICATED: "Wrong username or password.",
  FORBIDDEN: "You are not allowed to do this. Ask the owner.",
  NOT_FOUND: "Not found. Check and try again.",
  THROTTLED: "Too many tries. Wait a minute, then try again.",
  VALIDATION_ERROR: "Some fields need fixing. See the red notes.",
  STALE_VERSION: "Someone else changed this. Reload and try again.",
  PRICE_CHANGED: "The price changed. Check the new total, then save again.",
  INSUFFICIENT_STOCK: "Not enough water in stock for this sale.",
  BATCH_NOT_RELEASED: "This water is on hold and cannot be sold yet.",
  BATCH_BLOCKED: "This water is on hold and cannot be sold yet.",
  CREDIT_LIMIT_EXCEEDED: "This customer cannot owe more. Take cash for this sale.",
  DEPOSIT_NOT_FUNDED: "Take the bottle deposit before giving a new plant bottle.",
  DEPOSIT_POLICY_MISSING: "No bottle deposit is set for this bottle. Ask the owner.",
  RETURN_EXCEEDS_HOLDING: "More bottles returned than the customer has.",
  SHIFT_ALREADY_OPEN: "This till already has an open shift.",
  SHIFT_NOT_OPEN: "Your shift is closed. Open a shift to keep selling.",
  SHIFT_NOT_YOURS: "This shift belongs to another cashier. Open your own shift.",
  IDEMPOTENCY_CONFLICT: "This was already sent with different details. Start again.",
  CUSTOMER_REQUIRED: "Add a customer for this sale.",
  BILL_ALREADY_PAID: "This bill is already paid. The list is updated.",
  BILL_NOT_PAID: "This bill is not paid yet. The list is updated.",
  OPERATION_IN_PROGRESS: "Still saving. Wait a few seconds, then try again.",
  NOT_RETRYABLE: "Only failed messages can be sent again.",
};

/** Capability check that understands the owner's "*". */
export function can(capabilities: readonly string[], ...any: string[]): boolean {
  return capabilities.includes("*") || any.some((c) => capabilities.includes(c));
}

/**
 * Plain words for backend field errors, keyed by the last part of the field path
 * ("payment.tendered_amount" -> "tendered_amount"). Falls back to the server text.
 */
const FIELD_WORDS: Record<string, string> = {
  tendered_amount: "Cash must be the same as the total or more.",
  apply_amount: "Enter a valid amount.",
  quantity: "Enter a number more than 0.",
  cash_account_id: "Enter a valid till ID.",
  opening_float: "Enter a valid amount, like 500 or 500.00.",
  cash_shift_id: "Your shift is not open. Open a shift first.",
};

export function fieldError(fields: Record<string, string[]> | undefined, ...keys: string[]): string | null {
  if (!fields) return null;
  for (const [path, msgs] of Object.entries(fields)) {
    const last = path.split(".").at(-1) ?? path;
    if (keys.some((k) => path === k || last === k || path.startsWith(`${k}.`))) {
      return FIELD_WORDS[last] ?? msgs[0] ?? "Check this field.";
    }
  }
  return null;
}

export function friendlyError(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (error instanceof OutcomeUnknownError) return NO_CONNECTION;
  if (error instanceof ApiError) return BY_CODE[error.code] ?? (error.message || fallback);
  return fallback;
}

export function friendlyCode(code: string, message: string): string {
  return BY_CODE[code] ?? message;
}

/** Message (WhatsApp / SMS) wording, shared by every screen that shows a message. */
export const CHANNEL_LABEL: Record<string, string> = { WHATSAPP: "WhatsApp", SMS: "SMS", NONE: "No channel" };

export const PURPOSE_LABEL: Record<string, string> = {
  ORDER_ACCEPTED: "Order accepted",
  DELIVERY_DISPATCHED: "Delivery on the way",
  DELIVERY_COMPLETED: "Delivery done",
  PAYMENT_RECEIVED: "Payment received",
  INVOICE_OVERDUE: "Payment due",
  BILL_PAID: "Bill paid",
  BILL_UNPAID: "Please pay the bill",
};

export type Tone = "ok" | "wait" | "bad" | "warn" | "off";

export const MESSAGE_STATE: Record<string, { label: string; tone: Tone; help: string }> = {
  PENDING: { label: "Waiting", tone: "wait", help: "Not sent yet. It will go soon." },
  SUBMITTING: { label: "Sending", tone: "wait", help: "Sending now." },
  ACCEPTED_BY_PROVIDER: { label: "Sent", tone: "ok", help: "Sent. Not delivered yet." },
  DELIVERED: { label: "Delivered", tone: "ok", help: "The customer's phone got it." },
  READ: { label: "Read", tone: "ok", help: "The customer read it." },
  FAILED: { label: "Failed", tone: "bad", help: "Not sent. You can send it again." },
  UNKNOWN: { label: "Not sure", tone: "warn", help: "We do not know if it was sent." },
  CANCELLED: { label: "Not sent", tone: "off", help: "Not sent. The customer has no phone or no channel, or it was not needed." },
};

export function messageState(state: string) {
  return MESSAGE_STATE[state] ?? { label: state.toLowerCase().replace(/_/g, " "), tone: "off" as Tone, help: "" };
}

export function purposeLabel(purpose: string) {
  return PURPOSE_LABEL[purpose] ?? purpose.charAt(0) + purpose.slice(1).toLowerCase().replace(/_/g, " ");
}
