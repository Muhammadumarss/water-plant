import { useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, OutcomeUnknownError, type InvoiceDto, type Paginated } from "@wp/api-client";
import { displayMoney } from "@wp/domain";
import { useStaffServices } from "../../services";
import { NO_CONNECTION, friendlyCode, friendlyError } from "../../text";
import { useDebounced } from "../customers/useDebounced";

export interface BillsScreenProps {
  /** From /me: the user may send bill messages. Without it the buttons are hidden. */
  canMessage: boolean;
}

type Filter = "unpaid" | "paid" | "all";

const FILTERS: { key: Filter; label: string; status?: string }[] = [
  { key: "unpaid", label: "To collect", status: "UNPAID" },
  { key: "paid", label: "Already paid", status: "PAID" },
  { key: "all", label: "All bills" },
];

const money = (amount: string | null, currency: string) =>
  amount === null ? "-" : displayMoney({ amount, currency });

const day = (iso: string) =>
  new Date(iso).toLocaleDateString("en-PK", { timeZone: "Asia/Karachi", day: "numeric", month: "short", year: "numeric" });

/**
 * Bills, and one button to tell the customer. "Paid" sends a thank-you; "Not paid" asks for
 * payment. The message goes on the customer's own channel (WhatsApp or SMS), never both, and the
 * server refuses a message that does not match the bill's state.
 */
export function BillsScreen({ canMessage }: Readonly<BillsScreenProps>) {
  const { api } = useStaffServices();
  const [filter, setFilter] = useState<Filter>("unpaid");
  const [term, setTerm] = useState("");
  const [page, setPage] = useState(1);
  const debouncedTerm = useDebounced(term.trim());

  const status = FILTERS.find((f) => f.key === filter)?.status;
  const list = useQuery({
    queryKey: ["invoices", filter, debouncedTerm, page],
    queryFn: ({ signal }) =>
      api.invoices({ ...(status ? { status } : {}), q: debouncedTerm, page, pageSize: 20, signal }),
    placeholderData: keepPreviousData,
  });

  const staleRows = list.isPlaceholderData || debouncedTerm !== term.trim();
  const rows = list.data?.results ?? [];
  const pages = Math.max(1, Math.ceil((list.data?.count ?? 0) / 20));

  function changeFilter(next: Filter) {
    setFilter(next);
    setPage(1);
  }

  return (
    <div className="page page--narrow">
      <div className="page__head">
        <div>
          <h1 className="page__title">Bills</h1>
          <p className="page__lead">See who has paid, and tell a customer about their bill.</p>
        </div>
      </div>

      <div className="bills__tools">
        <div className="tabs" role="group" aria-label="Show bills">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className="tab"
              aria-pressed={filter === f.key}
              onClick={() => changeFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="field bills__search">
          <label className="sr-only" htmlFor="bill-q">
            Find a bill by customer or bill number
          </label>
          <input
            id="bill-q"
            className="input"
            type="search"
            placeholder="Customer name or bill number"
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </div>

      {list.isLoading ? (
        <div className="skeleton" style={{ blockSize: 240 }} aria-busy="true" aria-label="Loading bills" />
      ) : list.isError ? (
        <div className="alert alert--error" role="alert">
          <p className="alert__title">Bills did not load.</p>
          <p>{friendlyError(list.error)}</p>
          <button type="button" className="btn btn--quiet" onClick={() => void list.refetch()}>
            Try again
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="empty">
          <p className="empty__title">{term ? "No bill found." : filter === "unpaid" ? "Everyone has paid." : "No bills yet."}</p>
          <p>{term ? "Check the spelling, or try the bill number." : "Bills show here after a sale."}</p>
        </div>
      ) : (
        <ul className="bills" aria-label="Bills">
          {rows.map((bill) => (
            <BillRow key={bill.id} bill={bill} canMessage={canMessage} disabled={staleRows} />
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="pager">
          <button type="button" className="btn btn--quiet" disabled={page <= 1 || list.isFetching} onClick={() => setPage((p) => p - 1)}>
            Back
          </button>
          <span className="num">
            Page {page} of {pages}
          </span>
          <button type="button" className="btn btn--quiet" disabled={page >= pages || list.isFetching} onClick={() => setPage((p) => p + 1)}>
            More
          </button>
        </div>
      )}
    </div>
  );
}

const STATE: Record<string, { label: string; tone: string }> = {
  PAID: { label: "Paid", tone: "ok" },
  PARTIAL: { label: "Part paid", tone: "warn" },
  UNPAID: { label: "Not paid", tone: "bad" },
};

function BillRow({ bill, canMessage, disabled }: Readonly<{ bill: InvoiceDto; canMessage: boolean; disabled: boolean }>) {
  const { api, newOperationId } = useStaffServices();
  const qc = useQueryClient();
  const paid = bill.status === "PAID";
  const state = STATE[bill.status] ?? { label: bill.status, tone: "off" };
  // Held across retries so pressing the button again cannot send two messages.
  const operationId = useRef<string | null>(null);

  const send = useMutation({
    mutationFn: () => {
      operationId.current ??= newOperationId();
      return api.sendBillNotice(bill.id, { operation_id: operationId.current, kind: paid ? "PAID" : "UNPAID" });
    },
    onSuccess: () => {
      operationId.current = null;
      void qc.invalidateQueries({ queryKey: ["notifications"] });
    },
    onError: (error) => {
      // The bill changed under us: show the real state before anything is sent again.
      if (error instanceof ApiError && (error.code === "BILL_ALREADY_PAID" || error.code === "BILL_NOT_PAID")) {
        operationId.current = null;
        void qc.invalidateQueries({ queryKey: ["invoices"] });
      }
    },
  });

  const unknown = send.error instanceof OutcomeUnknownError;

  return (
    <li className="bill">
      <div className="bill__main">
        <p className="bill__who">{bill.customer_name}</p>
        <p className="bill__meta">
          <span className="num">{bill.document_number}</span>
          <span>{day(bill.issued_at)}</span>
        </p>
      </div>

      <div className="bill__sums">
        <p className="bill__total num">{money(bill.total, bill.currency)}</p>
        {!paid && <p className="bill__left num">{money(bill.outstanding, bill.currency)} left</p>}
      </div>

      <div className="bill__side">
        <span className={`badge badge--${state.tone}`}>{state.label}</span>

        {canMessage && bill.can_message && (
          <>
            <button type="button" className="btn btn--primary btn--sm" onClick={() => send.mutate()} disabled={disabled || send.isPending}>
              {send.isPending ? "Sending…" : paid ? "Tell them it is paid" : "Ask them to pay"}
            </button>
            {send.isSuccess && (
              <p className="msg__done">
                Message queued for {bill.customer_name}. Check Messages for the result.
              </p>
            )}
            {send.error && (
              <p className="field__error" role="alert">
                {unknown
                  ? `${NO_CONNECTION} Press again. It will not send twice.`
                  : send.error instanceof ApiError
                    ? friendlyCode(send.error.code, send.error.message)
                    : "Message not sent. Try again."}
              </p>
            )}
          </>
        )}
        {canMessage && !bill.can_message && <p className="msg__help">Guest sale. Nobody to message.</p>}
      </div>
    </li>
  );
}

/** Narrow helper used by the host to show the count of unpaid bills in the menu. */
export function unpaidCount(data: Paginated<InvoiceDto> | undefined): number {
  return data?.count ?? 0;
}
