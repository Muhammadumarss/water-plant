import { describe, expect, it, vi } from "vitest";
import { ApiError, OutcomeUnknownError, createHttpTransport } from "./index";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

describe("http transport", () => {
  it("maps the backend error envelope and request id", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      json(409, { error: { code: "PRICE_CHANGED", message: "Prices changed.", fields: {}, request_id: "req-1", details: { lines: [] } } }),
    );
    const t = createHttpTransport({ fetchImpl });
    await expect(t.request({ path: "/x" })).rejects.toMatchObject({
      name: "ApiError",
      code: "PRICE_CHANGED",
      status: 409,
      requestId: "req-1",
    });
  });

  it("reads Retry-After on 429", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      json(429, { error: { code: "THROTTLED", message: "slow down", retryable: true } }, { "Retry-After": "7" }),
    );
    const t = createHttpTransport({ fetchImpl });
    const err = (await t.request({ path: "/x" }).catch((e: unknown) => e)) as ApiError;
    expect(err.retryAfterSeconds).toBe(7);
    expect(err.retryable).toBe(true);
  });

  it("a dropped command with an idempotency key is an UNKNOWN outcome, not a plain failure", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("network"));
    const t = createHttpTransport({ fetchImpl });
    await expect(
      t.request({ method: "POST", path: "/sales/complete", body: {}, idempotencyKey: "op-1" }),
    ).rejects.toBeInstanceOf(OutcomeUnknownError);
  });

  it("a dropped read is a retryable network error", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new TypeError("network"));
    const t = createHttpTransport({ fetchImpl });
    await expect(t.request({ path: "/me" })).rejects.toMatchObject({ code: "NETWORK_ERROR", retryable: true });
  });

  it("sends Idempotency-Key and CSRF on unsafe requests only", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(200, { ok: true }));
    const t = createHttpTransport({ fetchImpl, getCsrfToken: async () => "tok" });
    await t.request({ method: "POST", path: "/p", body: {}, idempotencyKey: "k1" });
    await t.request({ path: "/g" });
    const post = fetchImpl.mock.calls[0]![1] as RequestInit;
    const get = fetchImpl.mock.calls[1]![1] as RequestInit;
    expect((post.headers as Record<string, string>)["Idempotency-Key"]).toBe("k1");
    expect((post.headers as Record<string, string>)["X-CSRFToken"]).toBe("tok");
    expect((get.headers as Record<string, string>)["X-CSRFToken"]).toBeUndefined();
  });

  it("notifies the host on 401", async () => {
    const onUnauthenticated = vi.fn();
    const fetchImpl = vi.fn().mockResolvedValue(json(401, { error: { code: "UNAUTHENTICATED", message: "no" } }));
    const t = createHttpTransport({ fetchImpl, onUnauthenticated });
    await t.request({ path: "/me" }).catch(() => undefined);
    expect(onUnauthenticated).toHaveBeenCalledOnce();
  });
});
