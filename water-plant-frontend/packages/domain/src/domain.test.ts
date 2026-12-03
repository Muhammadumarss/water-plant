import { describe, expect, it } from "vitest";
import {
  addMoney,
  canonicalJson,
  hashPayload,
  multiplyMoney,
  previewChange,
  reduceOperation,
  replayInput,
  subtractMoney,
  type OperationState,
} from "./index";

describe("money previews", () => {
  it("uses decimal arithmetic without float error", () => {
    expect(addMoney("0.10", "0.20")).toBe("0.30");
    expect(subtractMoney("1000.00", "800.00")).toBe("200.00");
    expect(multiplyMoney("100.00", "3")).toBe("300.00");
  });

  it("matches the reference fixture: tender 1000, apply 800 => change 200", () => {
    const water = multiplyMoney("100.00", "3");
    const applied = addMoney(water, "500.00");
    expect(applied).toBe("800.00");
    expect(previewChange("1000.00", applied)).toBe("200.00");
  });

  it("never previews negative change", () => {
    expect(previewChange("100.00", "800.00")).toBe("0.00");
  });

  it("rejects non-decimal input", () => {
    expect(() => addMoney("abc", "1")).toThrow();
  });
});

describe("operation state machine", () => {
  type S = OperationState<{ id: string }>;
  let n = 0;
  const newId = () => `op-${++n}`;

  it("double submit keeps one operation id", () => {
    let s: S = { kind: "draft" };
    s = reduceOperation(s, { type: "submit", payload: { a: 1 }, newId });
    const first = s;
    s = reduceOperation(s, { type: "submit", payload: { a: 1 }, newId });
    expect(s).toBe(first);
  });

  it("timeout moves to unknown and blocks replacement", () => {
    let s: S = { kind: "draft" };
    s = reduceOperation(s, { type: "submit", payload: { a: 1 }, newId });
    const id = (s as { operationId: string }).operationId;
    s = reduceOperation(s, { type: "unknownOutcome" });
    expect(s.kind).toBe("unknown");
    // a fresh submit with a different payload must NOT mint a new id
    const after = reduceOperation(s, { type: "submit", payload: { a: 2 }, newId });
    expect(after).toBe(s);
    // edit is not allowed while unresolved
    expect(reduceOperation(s, { type: "edit" })).toBe(s);
    // replay uses the identical id and payload
    expect(replayInput(s)).toEqual({ operationId: id, payload: { a: 1 } });
  });

  it("unknown resolves to confirmed with the original id", () => {
    let s: S = { kind: "draft" };
    s = reduceOperation(s, { type: "submit", payload: { a: 1 }, newId });
    const id = (s as { operationId: string }).operationId;
    s = reduceOperation(s, { type: "unknownOutcome" });
    s = reduceOperation(s, { type: "succeeded", result: { id: "inv-1" } });
    expect(s).toEqual({ kind: "confirmed", operationId: id, result: { id: "inv-1" } });
  });

  it("known rejection allows edit, and the next submit gets a NEW id", () => {
    let s: S = { kind: "draft" };
    s = reduceOperation(s, { type: "submit", payload: { a: 1 }, newId });
    const oldId = (s as { operationId: string }).operationId;
    s = reduceOperation(s, { type: "rejected", code: "PRICE_CHANGED", message: "Prices changed." });
    expect(s.kind).toBe("rejected");
    s = reduceOperation(s, { type: "edit" });
    expect(s.kind).toBe("draft");
    s = reduceOperation(s, { type: "submit", payload: { a: 2 }, newId });
    expect((s as { operationId: string }).operationId).not.toBe(oldId);
  });

  it("canonical hashing ignores key order", () => {
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(canonicalJson({ a: [2, { c: 2, d: 1 }], b: 1 }));
    expect(hashPayload({ a: 1, b: 2 })).toBe(hashPayload({ b: 2, a: 1 }));
    expect(hashPayload({ a: 1 })).not.toBe(hashPayload({ a: 2 }));
  });
});
