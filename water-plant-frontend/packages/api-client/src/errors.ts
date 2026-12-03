/** Backend error envelope: {"error": {code, message, fields, request_id, retryable, details?}} */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string[]>;
  readonly requestId: string | null;
  readonly retryable: boolean;
  readonly retryAfterSeconds: number | null;
  readonly details: unknown;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    fields?: Record<string, string[]>;
    requestId?: string | null;
    retryable?: boolean;
    retryAfterSeconds?: number | null;
    details?: unknown;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.fields = init.fields ?? {};
    this.requestId = init.requestId ?? null;
    this.retryable = init.retryable ?? false;
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
    this.details = init.details;
  }
}

/**
 * A mutation was sent but no response arrived (timeout, dropped connection). The server may have
 * committed it. The caller MUST resolve it with an identical replay, never a fresh operation id.
 */
export class OutcomeUnknownError extends Error {
  constructor(message = "The server did not confirm the result.") {
    super(message);
    this.name = "OutcomeUnknownError";
  }
}

interface Envelope {
  error?: {
    code?: string;
    message?: string;
    fields?: Record<string, string[]>;
    request_id?: string | null;
    retryable?: boolean;
    details?: unknown;
  };
}

export function parseApiError(status: number, body: unknown, retryAfterHeader: string | null): ApiError {
  const err = (body as Envelope | null)?.error;
  const retryAfter = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : NaN;
  return new ApiError({
    status,
    code: err?.code ?? `HTTP_${status}`,
    message: err?.message ?? "The request failed.",
    fields: err?.fields ?? {},
    requestId: err?.request_id ?? null,
    retryable: err?.retryable ?? false,
    retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : null,
    details: err?.details,
  });
}
