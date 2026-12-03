import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationDto } from "@wp/api-client";
import { useStaffServices } from "../../services";
import { CHANNEL_LABEL, friendlyError, messageState, purposeLabel } from "../../text";

export interface MessagesScreenProps {
  /** From /me: the user holds `notification.retry` (or `*`). Without it, "Send again" is hidden. */
  canRetry: boolean;
}

type Filter = "all" | "problem";
const PROBLEM = new Set(["FAILED", "UNKNOWN", "CANCELLED"]);
const IN_FLIGHT = new Set(["PENDING", "SUBMITTING"]);
const PAGE_SIZE = 20;

const when = (iso: string) =>
  new Date(iso).toLocaleString("en-PK", {
    timeZone: "Asia/Karachi",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/**
 * WhatsApp and SMS messages the system sent to customers. Each message goes by ONE channel only
 * (the customer's choice). Both filters and counts come from the server, so old failures cannot
 * disappear after the first page.
 */
export function MessagesScreen({ canRetry }: Readonly<MessagesScreenProps>) {
  const { api } = useStaffServices();
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(1);
  const problem = filter === "problem";
  const list = useQuery({
    queryKey: ["notifications", filter, page],
    queryFn: ({ signal }) => api.notifications({ problem, page, pageSize: PAGE_SIZE, signal }),
    refetchInterval: (q) => (q.state.data?.results.some((n) => IN_FLIGHT.has(n.state)) ? 10_000 : false),
  });
  const problemCount = useQuery({
    queryKey: ["notifications", "problem-count"],
    queryFn: ({ signal }) => api.notifications({ problem: true, page: 1, pageSize: 1, signal }),
    staleTime: 30_000,
  });

  const rows = list.data?.results ?? [];
  const total = list.data?.count ?? 0;
  const problems = problemCount.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  function changeFilter(next: Filter) {
    setFilter(next);
    setPage(1);
  }

  return (
    <div className="page page--narrow">
      <div className="page__head">
        <div>
          <h1 className="page__title">Messages</h1>
          <p className="page__lead">
            Customers get a WhatsApp or SMS after an order, delivery or payment. Each customer gets it on one channel only.
          </p>
        </div>
        <button type="button" className="btn btn--quiet" onClick={() => void list.refetch()} disabled={list.isFetching}>
          {list.isFetching ? "Loading…" : "Refresh"}
        </button>
      </div>

      <div className="tabs" role="group" aria-label="Show messages">
        <button type="button" className="tab" aria-pressed={filter === "all"} onClick={() => changeFilter("all")}>
          All <span className="tab__count num">{filter === "all" ? total : ""}</span>
        </button>
        <button type="button" className="tab" aria-pressed={filter === "problem"} onClick={() => changeFilter("problem")}>
          Not sent <span className="tab__count num">{problems}</span>
        </button>
      </div>

      {list.isLoading ? (
        <div className="skeleton" style={{ blockSize: 220 }} aria-busy="true" aria-label="Loading messages" />
      ) : list.isError ? (
        <div className="alert alert--error" role="alert">
          <p className="alert__title">Messages did not load.</p>
          <p>{friendlyError(list.error)}</p>
          <button type="button" className="btn btn--quiet" onClick={() => void list.refetch()}>
            Try again
          </button>
        </div>
      ) : rows.length === 0 ? (
        <div className="empty">
          <p className="empty__title">{problem ? "No failed messages." : "No messages yet."}</p>
          <p>{problem ? "All messages were sent." : "Messages show here after an order, delivery or payment."}</p>
        </div>
      ) : (
        <ul className="msgs" aria-label="Messages">
          {rows.map((n) => (
            <MessageRow key={n.id} n={n} canRetry={canRetry} />
          ))}
        </ul>
      )}

      {pages > 1 && (
        <div className="pager">
          <button type="button" className="btn btn--quiet" disabled={page <= 1 || list.isFetching} onClick={() => setPage((p) => p - 1)}>
            Back
          </button>
          <span className="num">Page {page} of {pages}</span>
          <button type="button" className="btn btn--quiet" disabled={page >= pages || list.isFetching} onClick={() => setPage((p) => p + 1)}>
            More
          </button>
        </div>
      )}
    </div>
  );
}

function MessageRow({ n, canRetry }: Readonly<{ n: NotificationDto; canRetry: boolean }>) {
  const { api } = useStaffServices();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const state = messageState(n.state);
  const retryable = n.state === "FAILED" || n.state === "UNKNOWN";
  const channel = CHANNEL_LABEL[n.channel] ?? n.channel;

  const retry = useMutation({
    mutationFn: () => api.retryNotification(n.id),
    onSuccess: () => {
      setConfirming(false);
      // This row may move between filters; invalidate the paged lists and counts instead of editing
      // one cache shape by hand.
      void qc.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  function onSendAgain() {
    if (n.state === "UNKNOWN" && !confirming) return setConfirming(true);
    retry.mutate();
  }

  return (
    <li className={`msg${PROBLEM.has(n.state) ? " msg--problem" : ""}`}>
      <div className="msg__main">
        <p className="msg__who">{n.customer_name || "Customer"}</p>
        <p className="msg__what">{purposeLabel(n.purpose)}</p>
        <p className="msg__meta">
          <span className={`channel channel--${n.channel.toLowerCase()}`} title="Message channel">
            {n.channel === "NONE" ? "No channel" : `By ${channel}`}
          </span>
          {n.recipient ? <span className="num">To {n.recipient}</span> : <span>No phone number</span>}
          <time dateTime={n.created_at}>{when(n.created_at)}</time>
        </p>
      </div>

      <div className="msg__side" aria-live="polite">
        <span className={`badge badge--${state.tone}`}>{state.label}</span>
        {state.help && <p className="msg__help">{state.help}</p>}

        {retry.isSuccess && <p className="msg__done">Sending again by {channel}.</p>}
        {retry.isError && (
          <p className="field__error" role="alert">
            Could not queue the message again. {friendlyError(retry.error)}
          </p>
        )}

        {canRetry && retryable && !retry.isSuccess && (
          <div className="msg__actions">
            {confirming && <p className="msg__help">The customer may get it twice. Send again?</p>}
            <button type="button" className="btn btn--primary btn--sm" onClick={onSendAgain} disabled={retry.isPending}>
              {retry.isPending ? "Queuing…" : confirming ? "Yes, queue again" : `Queue again by ${channel}`}
            </button>
            {confirming && (
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            )}
          </div>
        )}
        {!canRetry && retryable && <p className="msg__help">Ask the owner to queue it again.</p>}
      </div>
    </li>
  );
}
