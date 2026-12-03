import { useMemo, useReducer, useRef, useState, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, OutcomeUnknownError, type CompleteSaleInput, type CustomerDto, type SaleResultDto } from "@wp/api-client";
import {
  addMoney,
  displayMoney,
  isMoneyString,
  multiplyMoney,
  previewChange,
  reduceOperation,
  replayInput,
  type OperationState,
} from "@wp/domain";
import { FieldError, RequiredTag, Stepper, describedBy } from "@wp/web-ui";
import { useStaffServices } from "../../services";
import { fieldError, friendlyCode } from "../../text";
import { CustomerPicker } from "../customers/CustomerPicker";
import { AccountBalances } from "./AccountBalances";

type SaleState = OperationState<SaleResultDto>;

export interface SaleScreenProps {
  /** Open cash shift id. Supplied by the shift flow; see gap G-05 for how it is discovered. */
  cashShiftId: string;
  /** The server says the shift is closed or not this cashier's. The host goes back to "Open shift". */
  onShiftLost?: () => void;
}

const SHIFT_CODES = new Set(["SHIFT_NOT_OPEN", "SHIFT_NOT_YOURS"]);

const PKR = (amount: string) => displayMoney({ amount, currency: "PKR" });

/**
 * "New sale" remounts the form, so every field and the operation state start clean without a page
 * reload. Cached products stay loaded, so the next sale starts at once.
 */
export function SaleScreen({ cashShiftId, onShiftLost }: Readonly<SaleScreenProps>) {
  const [round, setRound] = useState(0);
  return (
    <SaleForm
      key={round}
      cashShiftId={cashShiftId}
      {...(onShiftLost ? { onShiftLost } : {})}
      onNewSale={() => setRound((n) => n + 1)}
    />
  );
}

function SaleForm({ cashShiftId, onShiftLost, onNewSale }: Readonly<SaleScreenProps & { onNewSale: () => void }>) {
  const { api, newOperationId } = useStaffServices();
  const qc = useQueryClient();
  const [state, dispatch] = useReducer(
    (s: SaleState, e: Parameters<typeof reduceOperation<SaleResultDto>>[1]) => reduceOperation(s, e),
    { kind: "draft" } as SaleState,
  );

  const [customer, setCustomer] = useState<CustomerDto | null>(null);
  // Guest: a walk-in who pays cash now. No customer record is kept. The server enforces the limits.
  const [guest, setGuest] = useState(false);
  const [productId, setProductId] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [returnQty, setReturnQty] = useState("0");
  const [depositAmount, setDepositAmount] = useState("0");
  const [tendered, setTendered] = useState("");
  // Field notes show only after the cashier tries to save, so the form does not shout while typing.
  const [tried, setTried] = useState(false);
  const slipRef = useRef<HTMLDivElement>(null);
  const sending = useRef(false);

  const products = useQuery({ queryKey: ["products"], queryFn: () => api.products() });
  const summary = useQuery({
    queryKey: ["account-summary", customer?.id],
    queryFn: () => api.accountSummary(customer!.id),
    enabled: !!customer,
  });

  const product = products.data?.find((p) => p.id === productId);
  const holding = summary.data?.bottle_holdings[0];
  const held = holding ? Number(holding.quantity) || 0 : 0;

  // ---- field checks (client side, same rules the server applies) ----
  const qtyOk = isMoneyString(quantity) && Number(quantity) > 0;
  const depositOk = depositAmount.trim() === "" || isMoneyString(depositAmount);
  const tenderOk = tendered.trim() === "" || isMoneyString(tendered);
  const returnOk = /^\d+$/.test(returnQty.trim() || "0") && Number(returnQty || 0) <= held;

  // PREVIEW ONLY. The server decides final totals; the slip says so until the sale is saved.
  const preview = useMemo(() => {
    if (!product?.price || !qtyOk || !depositOk) return null;
    try {
      const water = multiplyMoney(product.price.amount, quantity);
      const toCollect = addMoney(water, depositAmount.trim() || "0");
      return { water, toCollect, change: tendered && tenderOk ? previewChange(tendered, toCollect) : null };
    } catch {
      return null;
    }
  }, [product, quantity, qtyOk, depositAmount, depositOk, tendered, tenderOk]);

  const short = !!preview && tendered.trim() !== "" && tenderOk && Number(tendered) < Number(preview.toCollect);

  const locked = state.kind === "submitting" || state.kind === "unknown" || state.kind === "confirmed";
  const confirmed = state.kind === "confirmed" ? state.result : null;
  const serverFields = state.kind === "rejected" ? state.fields : undefined;

  // A guest cannot take our bottles or owe money. Say so at the field, before the server refuses.
  const needsCustomer =
    guest && product?.sale_mode === "RETURNABLE_BOTTLE"
      ? "Add a customer to record bottles they will return."
      : guest && preview && tendered.trim() !== "" && tenderOk && Number(tendered) < Number(preview.toCollect)
        ? `Take ${PKR(preview.toCollect)} from a guest, or add a customer to pay later.`
        : guest && preview && tendered.trim() === ""
          ? "Enter the cash a guest is paying, or add a customer to pay later."
          : null;

  const errors = {
    customer: !customer && !guest ? "Choose a customer." : needsCustomer,
    product: !product ? "Choose what the customer is buying." : null,
    quantity: !qtyOk ? "Enter a number more than 0." : fieldError(serverFields, "quantity"),
    returns: !returnOk
      ? held
        ? `Enter 0 to ${held}. The customer has ${held} bottles.`
        : "The customer has no plant bottles to return."
      : fieldError(serverFields, "bottle_returns"),
    deposit: !depositOk ? "Enter a valid amount, like 500." : null,
    tendered: !tenderOk
      ? "Enter a valid amount, like 1000."
      : short
        ? `Cash is less than the total. Take ${PKR(preview!.toCollect)} or more, or leave it empty if they pay later.`
        : fieldError(serverFields, "tendered_amount", "payment"),
  };
  const show = (key: keyof typeof errors) => (tried || serverFields ? errors[key] : null);
  const blocking = Object.entries(errors).some(([k, v]) => v && !(serverFields && fieldError(serverFields, k)));

  const sale = useMutation({
    mutationFn: (input: CompleteSaleInput) => api.completeSale(input),
    onSuccess: (result) => {
      dispatch({ type: "succeeded", result });
      // Balances and messages changed on the server.
      void qc.invalidateQueries({ queryKey: ["account-summary"] });
      void qc.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (error) => {
      if (error instanceof OutcomeUnknownError) return dispatch({ type: "unknownOutcome" });
      if (error instanceof ApiError) {
        if (error.code === "PRICE_CHANGED") void qc.invalidateQueries({ queryKey: ["products"] });
        return dispatch({
          type: "rejected",
          code: error.code,
          message: error.message,
          fields: error.fields,
          ...(error.requestId ? { requestId: error.requestId } : {}),
        });
      }
      dispatch({ type: "unknownOutcome" });
    },
  });

  function buildInput(operationId: string): CompleteSaleInput {
    return {
      operation_id: operationId,
      customer_id: customer?.id ?? null, // null = guest sale

      cash_shift_id: cashShiftId,
      lines: product ? [{ product_id: product.id, quantity, accepted_price_version: product.price_version }] : [],
      bottle_returns:
        holding && Number(returnQty) > 0 ? [{ container_type_id: holding.container_type_id, quantity: Number(returnQty) }] : [],
      payment: tendered
        ? { method: "CASH", tendered_amount: tendered, apply_amount: preview?.toCollect ?? "0.00", currency: "PKR" }
        : null,
    };
  }

  function confirm() {
    // The ref blocks a fast second click that lands before React re-renders the disabled button.
    if (locked || sending.current) return;
    setTried(true);
    if (state.kind === "rejected") dispatch({ type: "edit" }); // a changed sale is a new intent
    if (blocking || (!customer && !guest) || !product || !preview) return;
    // The reducer mints the id once; later clicks reuse the in-flight state.
    const input = buildInput(newOperationId());
    dispatch({ type: "submit", payload: input, newId: () => input.operation_id });
    sending.current = true;
    sale.mutate(input, { onSettled: () => (sending.current = false) });
  }

  /** Unknown outcome: replay the IDENTICAL id and payload. Never a fresh sale. */
  function resolveUnknown() {
    const replay = replayInput(state);
    if (!replay) return;
    sale.mutate(replay.payload as CompleteSaleInput);
  }

  /** Choosing, changing or clearing the customer. Everything else entered in the sale is kept. */
  function chooseCustomer(c: CustomerDto | null) {
    setCustomer(c);
    setGuest(false);
    // Bottles returned belong to the old customer, so start again from 0.
    setReturnQty("0");
  }

  /** "Continue as guest", or "Add a customer" from the guest row. */
  function toggleGuest() {
    setGuest((wasGuest) => !wasGuest);
    setCustomer(null);
    setReturnQty("0");
  }

  function onEnterSave(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      confirm();
    }
  }

  const quick = preview ? quickCash(preview.toCollect) : [];
  const todo = [errors.customer, errors.product].filter(Boolean) as string[];

  let returnsHint: string;
  if (guest) returnsHint = "A guest cannot return our bottles. Add a customer first.";
  else if (!customer) returnsHint = "Choose a customer first.";
  else if (held) returnsHint = `The customer has ${held} of our bottles.`;
  else returnsHint = "The customer has none of our bottles.";

  return (
    <div className="page">
      <h1 className="sr-only">New sale</h1>
      <div className="sale">
        <div>
          {/* ---- 1. who is buying ---- */}
          <section className="panel" aria-labelledby="cust-h">
            <h2 className="panel__title" id="cust-h">
              1. Customer
              {!customer && !guest && <RequiredTag />}
            </h2>
            <CustomerPicker
              value={customer}
              onChange={chooseCustomer}
              guest={guest}
              onGuest={toggleGuest}
              error={show("customer")}
              locked={locked}
            />
            {customer && (
              <AccountBalances
                summary={confirmed ? confirmed.account_summary ?? undefined : summary.data}
                loading={summary.isLoading && !confirmed}
                error={summary.isError && !confirmed}
                heading={confirmed ? "Balance after this sale" : "Customer balance"}
                onRetry={() => void summary.refetch()}
              />
            )}
          </section>
          {/* ---- 2. items ---- */}
          <fieldset className="panel" disabled={locked} style={{ border: "1px solid var(--frost-200)", marginInline: 0 }}>
            <legend className="sr-only">Items</legend>
            <h2 className="panel__title" id="prod-h">
              2. What are they buying?
              {!product && <RequiredTag />}
            </h2>
            {products.isLoading && <div className="skeleton" style={{ blockSize: 92 }} aria-busy="true" aria-label="Loading products" />}
            {products.isError && (
              <div className="alert alert--error" role="alert">
                <p className="alert__title">Products did not load.</p>
                <button type="button" className="btn btn--quiet" onClick={() => void products.refetch()}>
                  Try again
                </button>
              </div>
            )}
            {products.data && products.data.length === 0 && (
              <div className="empty">
                <p className="empty__title">No products yet.</p>
                <p>Ask the owner to add products and prices.</p>
              </div>
            )}
            <div className="tiles" role="group" aria-labelledby="prod-h" aria-describedby={show("product") ? "prod-err" : undefined}>
              {products.data?.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="tile"
                  aria-pressed={p.id === productId}
                  disabled={!p.price}
                  onClick={() => setProductId(p.id)}
                >
                  <span className="tile__name">{p.name}</span>
                  <span className="tile__price num">{p.price ? `${PKR(p.price.amount)} / ${p.unit}` : "No price yet"}</span>
                  <span className="tile__mode">{p.sale_mode === "RETURNABLE_BOTTLE" ? "Our bottle. Deposit needed." : "Customer's own bottle"}</span>
                </button>
              ))}
            </div>
            <div style={{ marginBlockStart: 8 }}>
              <FieldError id="prod-err">{show("product")}</FieldError>
            </div>

            <div className="form-grid" style={{ marginBlockStart: 14 }}>
              <Stepper
                id="qty"
                label={`How many (${product?.unit ?? "units"})`}
                noun="quantity"
                value={quantity}
                onChange={setQuantity}
                min={1}
                required
                error={show("quantity")}
              />
              <Stepper
                id="ret"
                label="Empty bottles returned"
                noun="empty bottles"
                value={returnQty}
                onChange={setReturnQty}
                error={show("returns")}
                {...(guest ? { max: 0 } : { max: held })}
                hint={returnsHint}
              />
            </div>
          </fieldset>

          {/* ---- 3. cash ---- */}
          <fieldset className="panel" disabled={locked} style={{ border: "1px solid var(--frost-200)", marginInline: 0 }}>
            <legend className="sr-only">Cash</legend>
            <h2 className="panel__title">3. Cash</h2>
            <div className="form-grid">
              <div className="field">
                <label className="field__label" htmlFor="dep">
                  Bottle deposit (PKR)
                </label>
                <input
                  id="dep"
                  className="input input--money"
                  inputMode="decimal"
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  aria-invalid={show("deposit") ? true : undefined}
                  aria-describedby={describedBy(show("deposit") && "dep-err", "dep-hint")}
                />
                <FieldError id="dep-err">{show("deposit")}</FieldError>
                <p className="field__hint" id="dep-hint">
                  {guest ? "A guest cannot take our bottles, so keep this 0." : "Only when you give a new bottle. Keep 0 for refills."}
                </p>
              </div>
              <div className="field">
                <label className="field__label" htmlFor="tender">
                  Cash received (PKR)
                </label>
                <input
                  id="tender"
                  className="input input--money"
                  inputMode="decimal"
                  value={tendered}
                  onChange={(e) => setTendered(e.target.value)}
                  onKeyDown={onEnterSave}
                  aria-invalid={show("tendered") || short ? true : undefined}
                  aria-describedby={describedBy((show("tendered") || short) && "tender-err", "tender-hint")}
                />
                {quick.length > 0 && (
                  <div className="quick" role="group" aria-label="Quick cash amounts">
                    {quick.map((q) => (
                      <button key={q.value} type="button" className="btn btn--quiet" onClick={() => setTendered(q.value)}>
                        {q.label}
                      </button>
                    ))}
                  </div>
                )}
                {/* Short cash is shown at once: the cashier must see it before handing over water. */}
                <FieldError id="tender-err">{show("tendered") ?? (short ? errors.tendered : null)}</FieldError>
                <p className="field__hint" id="tender-hint">
                  {guest ? "A guest pays the full amount now." : "Leave empty if the customer pays later."} Press{" "}
                  <kbd>Enter</kbd> to save.
                </p>
              </div>
            </div>
          </fieldset>
        </div>

        {/* ---- the slip ---- */}
        <div className="slip-col" ref={slipRef}>
          <div className={`slip${confirmed ? " slip--printed" : ""}`} aria-live="polite">
            <div className="slip__head">
              <h2 className="slip__title">{confirmed ? "Sale saved" : "Sale slip"}</h2>
              <span className="slip__tag">{confirmed ? <span className="stamp">Saved</span> : "Not saved yet"}</span>
            </div>
            {(guest || confirmed?.guest) && <p className="slip__who">Guest sale</p>}

            {confirmed ? (
              <ConfirmedRows result={confirmed} />
            ) : preview ? (
              <dl className="slip__rows">
                <div className="slip__row">
                  <dt>
                    {quantity} × {product?.name}
                  </dt>
                  <dd className="num">{PKR(preview.water)}</dd>
                </div>
                {Number(depositAmount) > 0 && (
                  <div className="slip__row">
                    <dt>Bottle deposit</dt>
                    <dd className="num">{PKR(depositAmount)}</dd>
                  </div>
                )}
                <div className="slip__total">
                  <dt className="slip__total-label">Total</dt>
                  <dd className="slip__total-amount num" style={{ margin: 0 }}>
                    {PKR(preview.toCollect)}
                  </dd>
                </div>
                {preview.change && !short && (
                  <div className="slip__change">
                    <dt>Change to give</dt>
                    <dd className="slip__change-amount num" style={{ margin: 0 }}>
                      {PKR(preview.change)}
                    </dd>
                  </div>
                )}
                {!tendered && customer && (
                  <div className="slip__row">
                    <dt>Payment</dt>
                    <dd>Pay later</dd>
                  </div>
                )}
                {customer && (
                  <div className="slip__row">
                    <dt>Customer</dt>
                    <dd>{customer.display_name}</dd>
                  </div>
                )}
              </dl>
            ) : (
              <p className="slip__empty">Choose a product to see the total.</p>
            )}

            {!confirmed && preview && <p className="slip__note">The final total shows after you save.</p>}

            <div className="slip__actions">
              {state.kind === "submitting" && (
                <p className="alert alert--info" role="status">
                  <span className="alert__title">Saving the sale…</span>
                  <span>Keep this screen open.</span>
                </p>
              )}

              {state.kind === "rejected" && (
                <div className="alert alert--error" role="alert">
                  <p className="alert__title">Sale not saved.</p>
                  <p>{friendlyCode(state.code, state.message)}</p>
                  {state.code === "PRICE_CHANGED" && <p>The new prices are loaded. Check the total, then press Save sale.</p>}
                  {state.requestId && (
                    <p className="field__hint">
                      Help code: <span className="num">{state.requestId}</span>
                    </p>
                  )}
                  {SHIFT_CODES.has(state.code) && onShiftLost ? (
                    <button type="button" className="btn btn--primary" onClick={onShiftLost}>
                      Open shift
                    </button>
                  ) : (
                    <p>Fix it and press Save sale again. Your entries are kept.</p>
                  )}
                </div>
              )}

              {state.kind === "unknown" && (
                <div className="alert alert--warn" role="alert">
                  <p className="alert__title">We do not know if this sale was saved.</p>
                  <p>The internet may be down. Do not start a new sale. Press Check again. It will not charge twice.</p>
                  <button type="button" className="btn btn--primary" onClick={resolveUnknown} disabled={sale.isPending}>
                    {sale.isPending ? "Checking…" : "Check again"}
                  </button>
                </div>
              )}

              {confirmed ? (
                <div style={{ display: "grid", gap: 8 }} className="no-print">
                  <button type="button" className="btn btn--go btn--block" onClick={onNewSale} autoFocus>
                    New sale
                  </button>
                  <button type="button" className="btn btn--quiet btn--block" onClick={() => window.print()}>
                    Print slip
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn--go btn--block"
                    onClick={confirm}
                    disabled={locked}
                    aria-describedby={todo.length ? "sale-todo" : undefined}
                  >
                    {state.kind === "submitting" ? "Saving…" : "Save sale"}
                  </button>
                  {todo.length > 0 && (
                    <ul className="todo" id="sale-todo" aria-label="Still needed">
                      {todo.map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* phone: the total stays in reach while the cashier fills the form */}
      {!confirmed && preview && (
        <div className="slipbar" role="region" aria-label="Sale total">
          <div>
            <p className="slipbar__label">Total</p>
            <p className="slipbar__amount num">{PKR(preview.toCollect)}</p>
          </div>
          <button type="button" className="btn btn--primary" onClick={() => slipRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>
            See slip
          </button>
        </div>
      )}
    </div>
  );
}

function ConfirmedRows({ result }: Readonly<{ result: SaleResultDto }>) {
  return (
    <dl className="slip__rows">
      <div className="slip__row">
        <dt>Receipt</dt>
        <dd className="num">{result.receipt_reference ?? "-"}</dd>
      </div>
      {result.invoice && (
        <div className="slip__row">
          <dt>Bill total</dt>
          <dd className="num">{displayMoney(result.invoice.total)}</dd>
        </div>
      )}
      {Number(result.deposit_collected.amount) > 0 && (
        <div className="slip__row">
          <dt>Bottle deposit</dt>
          <dd className="num">{displayMoney(result.deposit_collected)}</dd>
        </div>
      )}
      {result.invoice && Number(result.invoice.outstanding.amount) > 0 && (
        <div className="slip__row">
          <dt>Still to pay</dt>
          <dd className="num">{displayMoney(result.invoice.outstanding)}</dd>
        </div>
      )}
      {result.payment && (
        <div className="slip__total">
          <dt className="slip__total-label">Cash received</dt>
          <dd className="slip__total-amount num" style={{ margin: 0 }}>
            {displayMoney(result.payment.received)}
          </dd>
        </div>
      )}
      <div className="slip__change">
        <dt>Change to give</dt>
        <dd className="slip__change-amount num" style={{ margin: 0 }}>
          {displayMoney(result.change_due)}
        </dd>
      </div>
    </dl>
  );
}

/** Exact amount plus the common notes that cover it. Purely a typing shortcut. */
function quickCash(toCollect: string): { value: string; label: string }[] {
  const need = Number(toCollect);
  if (!(need > 0)) return [];
  const out = [{ value: Number(toCollect).toFixed(2), label: "Exact amount" }];
  for (const note of [500, 1000, 5000]) {
    if (note > need) out.push({ value: note.toFixed(2), label: note.toLocaleString("en-PK") });
  }
  return out.slice(0, 4);
}
