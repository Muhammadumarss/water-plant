/**
 * Command state machine for money/stock commands (frontend architecture section 10).
 *
 *  Draft -> Submitting -> Confirmed | KnownRejected | OutcomeUnknown
 *  OutcomeUnknown -> Confirmed | KnownRejected (via identical replay or authorized lookup)
 *  KnownRejected -> Draft (edit => NEW operation id)
 *
 * Invariants: the operation id and payload are frozen at submit time. A double click or retry
 * reuses both. An edited payload is a new intent with a new id. While OutcomeUnknown, no new
 * operation may replace it.
 */
export type OperationState<TResult> =
  | { kind: "draft" }
  | { kind: "submitting"; operationId: string; payload: unknown; payloadHash: string }
  | { kind: "confirmed"; operationId: string; result: TResult }
  | { kind: "rejected"; operationId: string; code: string; message: string; fields: Record<string, string[]>; requestId?: string }
  | { kind: "unknown"; operationId: string; payload: unknown; payloadHash: string };

export type OperationEvent<TResult> =
  | { type: "submit"; payload: unknown; newId: () => string }
  | { type: "succeeded"; result: TResult }
  | { type: "rejected"; code: string; message: string; fields?: Record<string, string[]>; requestId?: string }
  | { type: "unknownOutcome" }
  | { type: "edit" };

/** Stable canonical JSON so equal payloads hash equally regardless of key order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function hashPayload(payload: unknown): string {
  // FNV-1a over canonical JSON. Used only to detect "same intent"; the server hashes authoritatively.
  const text = canonicalJson(payload);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

export function reduceOperation<T>(state: OperationState<T>, event: OperationEvent<T>): OperationState<T> {
  switch (event.type) {
    case "submit": {
      // Already in flight or unresolved: never mint a new id. Same payload => same operation.
      if (state.kind === "submitting" || state.kind === "unknown") {
        return state;
      }
      if (state.kind === "confirmed") return state;
      const payloadHash = hashPayload(event.payload);
      return { kind: "submitting", operationId: event.newId(), payload: event.payload, payloadHash };
    }
    case "succeeded":
      if (state.kind === "submitting" || state.kind === "unknown") {
        return { kind: "confirmed", operationId: state.operationId, result: event.result };
      }
      return state;
    case "rejected":
      if (state.kind === "submitting" || state.kind === "unknown") {
        return {
          kind: "rejected",
          operationId: state.operationId,
          code: event.code,
          message: event.message,
          fields: event.fields ?? {},
          ...(event.requestId ? { requestId: event.requestId } : {}),
        };
      }
      return state;
    case "unknownOutcome":
      if (state.kind === "submitting") {
        return { kind: "unknown", operationId: state.operationId, payload: state.payload, payloadHash: state.payloadHash };
      }
      return state;
    case "edit":
      // Editing is only allowed from a known-rejected state. Unknown outcomes must be resolved first.
      return state.kind === "rejected" ? { kind: "draft" } : state;
  }
}

/** Replay of an unknown operation must use the identical id and payload. */
export function replayInput<T>(state: OperationState<T>): { operationId: string; payload: unknown } | null {
  return state.kind === "unknown" ? { operationId: state.operationId, payload: state.payload } : null;
}
