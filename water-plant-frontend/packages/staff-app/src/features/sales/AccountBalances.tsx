import type { AccountSummaryDto } from "@wp/api-client";
import { displayMoney } from "@wp/domain";
import { BottleRow } from "@wp/web-ui";

interface Props {
  summary: AccountSummaryDto | undefined;
  loading: boolean;
  error: boolean;
  heading?: string;
  onRetry?: () => void;
}

/**
 * Four separate positions with explicit units. Money cells show rupees; the bottle cell shows a
 * count with pictograms, so bottles can never be read as currency. Dues are the only cell that
 * changes color, because dues are the only position that asks the cashier to act.
 */
export function AccountBalances({ summary, loading, error, heading = "Customer balance", onRetry }: Readonly<Props>) {
  if (loading) {
    return (
      <div aria-busy="true" aria-label="Loading balance">
        <div className="skeleton" style={{ blockSize: 148, marginBlockStart: 14 }} />
      </div>
    );
  }
  if (error || !summary) {
    return (
      <div className="alert alert--error" role="alert" style={{ marginBlockStart: 14 }}>
        <p className="alert__title">Balance did not load.</p>
        <p>Check the internet and try again.</p>
        {onRetry && (
          <button type="button" className="btn btn--quiet" onClick={onRetry}>
            Try again
          </button>
        )}
      </div>
    );
  }

  const total = summary.bottle_holdings.reduce((n, b) => n + (Number(b.quantity) || 0), 0);
  const hasDues = Number(summary.dues.amount) > 0;
  const bottlesText = summary.bottle_holdings.length
    ? summary.bottle_holdings.map((b) => `${b.quantity} ${b.unit} (${b.container_type})`).join(", ")
    : "0 bottles";

  return (
    <section aria-label={heading}>
      <h3 className="sr-only">{heading}</h3>
      <dl className="ledger">
        <div className={`ledger__cell${hasDues ? " ledger__cell--due" : ""}`}>
          <dt>{hasDues ? "Owes us (unpaid bills)" : "Owes us"}</dt>
          <dd className="num" data-testid="bal-dues">
            {displayMoney(summary.dues)}
          </dd>
        </div>
        <div className="ledger__cell">
          <dt>Bottle deposit (we give back)</dt>
          <dd className="num" data-testid="bal-deposit">
            {displayMoney(summary.deposit_balance)}
          </dd>
        </div>
        <div className="ledger__cell">
          <dt>Paid in advance</dt>
          <dd className="num" data-testid="bal-advance">
            {displayMoney(summary.advance_credit)}
          </dd>
        </div>
        <div className="ledger__cell ledger__cell--bottles">
          <dt>Our bottles with them</dt>
          <dd>
            <BottleRow count={total} />
            <span className="num" data-testid="bal-bottles">
              {bottlesText}
            </span>
          </dd>
        </div>
      </dl>
      <p className="asof">
        Updated at{" "}
        <time dateTime={summary.as_of}>
          {new Date(summary.as_of).toLocaleTimeString("en-PK", { timeZone: "Asia/Karachi", hour: "2-digit", minute: "2-digit" })}
        </time>
      </p>
    </section>
  );
}
