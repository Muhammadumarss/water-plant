import { ApiError, OutcomeUnknownError, parseApiError } from "./errors";

export interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  path: string; // relative to /api/v1, e.g. "/me"
  query?: Record<string, string | number | undefined>;
  body?: unknown;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export interface Transport {
  request<T>(options: RequestOptions): Promise<T>;
}

export interface HttpTransportConfig {
  /** Same-origin proxy path. Never a cross-origin Django URL in the browser. */
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Returns the CSRF token for unsafe browser requests. */
  getCsrfToken?: () => Promise<string>;
  /** Called on 401 so the host can drop private state and show sign-in. */
  onUnauthenticated?: () => void;
}

const UNSAFE = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export function createHttpTransport(config: HttpTransportConfig = {}): Transport {
  const baseUrl = config.baseUrl ?? "/api/v1";
  const doFetch = config.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const timeoutMs = config.timeoutMs ?? 15000;

  return {
    async request<T>(options: RequestOptions): Promise<T> {
      const method = options.method ?? "GET";
      const unsafe = UNSAFE.has(method);
      const url = new URL(`${baseUrl}${options.path}`, "http://placeholder.local");
      for (const [k, v] of Object.entries(options.query ?? {})) {
        if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
      }
      const target = `${url.pathname}${url.search}`;

      const headers: Record<string, string> = { Accept: "application/json" };
      if (options.body !== undefined) headers["Content-Type"] = "application/json";
      if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
      if (unsafe && config.getCsrfToken) headers["X-CSRFToken"] = await config.getCsrfToken();

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      options.signal?.addEventListener("abort", () => controller.abort());

      let response: Response;
      try {
        response = await doFetch(target, {
          method,
          headers,
          credentials: "same-origin",
          signal: controller.signal,
          ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
        });
      } catch {
        // No response. For a command with an idempotency key the server may have committed it.
        if (unsafe && options.idempotencyKey) throw new OutcomeUnknownError();
        throw new ApiError({ status: 0, code: "NETWORK_ERROR", message: "Could not reach the server.", retryable: true });
      } finally {
        clearTimeout(timer);
      }

      if (response.status === 204) return undefined as T;

      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        if (response.status === 401) config.onUnauthenticated?.();
        throw parseApiError(response.status, body, response.headers.get("Retry-After"));
      }
      return body as T;
    },
  };
}
