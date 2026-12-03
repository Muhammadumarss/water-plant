import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { CustomerDto } from "@wp/api-client";
import { FieldError, describedBy } from "@wp/web-ui";
import { useStaffServices } from "../../services";
import { friendlyError } from "../../text";
import { NewCustomerForm } from "./NewCustomerForm";
import { useDebounced } from "./useDebounced";

export interface CustomerPickerProps {
  /** The chosen customer, or null for nobody chosen yet. */
  value: CustomerDto | null;
  onChange: (customer: CustomerDto | null) => void;
  /** Guest mode: no customer record is kept for this sale. */
  guest: boolean;
  onGuest: () => void;
  /** Shown under the field after a failed save, or when the server asks for a customer. */
  error?: string | null;
  /** Hidden when the sale is being saved or is already saved. */
  locked?: boolean;
  /** Said once after a customer is added, so the cashier knows it worked. */
  onAdded?: (customer: CustomerDto) => void;
}

const PAGE = 8;

/**
 * One field for the whole "who is buying?" question: pick a customer, add one on the spot, or
 * serve a guest. Shared by the staff website and the desktop app; it talks to the API only
 * through the host-injected services, so there is one implementation for both.
 */
export function CustomerPicker({ value, onChange, guest, onGuest, error, locked, onAdded }: Readonly<CustomerPickerProps>) {
  const { api } = useStaffServices();
  const id = useId();
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [active, setActive] = useState(-1);
  const [added, setAdded] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const query = term.trim();
  const debouncedQuery = useDebounced(query);
  // The list opens with the first customers already shown, so an empty box is never a dead end.
  const list = useQuery({
    queryKey: ["customers", debouncedQuery, page],
    queryFn: ({ signal }) => api.searchCustomers(debouncedQuery, { page, pageSize: PAGE, signal }),
    enabled: open && !adding,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
  });

  // Placeholder rows belong to the old term/page. They may stay visible to avoid layout jumps, but
  // they are never selectable while the replacement page is loading.
  const staleRows = list.isPlaceholderData || debouncedQuery !== query;
  const results = list.data?.results ?? [];
  const total = list.data?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));

  useEffect(() => setPage(1), [query]);
  useEffect(() => setActive(-1), [results.length, page]);

  // Click outside closes the list, like any other menu.
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function choose(customer: CustomerDto) {
    onChange(customer);
    setOpen(false);
    setAdding(false);
    setTerm("");
  }

  function afterAdd(customer: CustomerDto) {
    choose(customer);
    setAdded(customer.display_name);
    onAdded?.(customer);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      // One past the last row is the "add new customer" action, so the keyboard reaches it too.
      const last = results.length;
      setActive((i) => (e.key === "ArrowDown" ? Math.min(i + 1, last) : Math.max(i - 1, 0)));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (!staleRows && active >= 0 && active < results.length) return choose(results[active]!);
      if (active === results.length || results.length === 0) return setAdding(true);
      return;
    }
    if (e.key === "Escape") setOpen(false);
  }

  if (adding) {
    return (
      <NewCustomerForm
        initialName={term.trim()}
        similar={results}
        onSaved={afterAdd}
        onCancel={() => {
          setAdding(false);
          setTimeout(() => inputRef.current?.focus(), 0);
        }}
      />
    );
  }

  // ---- chosen: show who, with a way back ----
  if (value) {
    return (
      <div className="who">
        <div>
          <p className="who__name">{value.display_name}</p>
          <p className="who__phone num">{value.contacts[0]?.phone_normalized ?? "No phone number"}</p>
          {added === value.display_name && (
            <p className="who__added" role="status">
              Customer added.
            </p>
          )}
        </div>
        {!locked && (
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => {
              onChange(null);
              setOpen(true);
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
          >
            Change customer
          </button>
        )}
      </div>
    );
  }

  // ---- guest: say so plainly, and offer the way back ----
  if (guest) {
    return (
      <div className="who">
        <div>
          <p className="who__name">Guest</p>
          <p className="who__phone">No customer record is kept. Cash in full, own bottles only.</p>
        </div>
        {!locked && (
          <button
            type="button"
            className="btn btn--quiet"
            onClick={() => {
              onGuest();
              setOpen(true);
              setTimeout(() => inputRef.current?.focus(), 0);
            }}
          >
            Add a customer
          </button>
        )}
      </div>
    );
  }

  const listId = `${id}-list`;
  const addLabel = query ? `Add “${query}” as a new customer` : "Add new customer";

  return (
    <div className="picker" ref={boxRef}>
      <label className="field__label" htmlFor={`${id}-q`}>
        Customer
      </label>
      <input
        id={`${id}-q`}
        ref={inputRef}
        className="input"
        type="search"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        placeholder="Name or phone number"
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        // Clicking the field reopens the list after it was closed, without retyping.
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(error && `${id}-err`, `${id}-hint`)}
      />
      <FieldError id={`${id}-err`}>{error}</FieldError>

      {open && (
        <div className="picker__panel">
          {list.isError ? (
            <div className="alert alert--error" role="alert">
              <p className="alert__title">Customers did not load.</p>
              <p>{friendlyError(list.error)}</p>
              <button type="button" className="btn btn--quiet btn--sm" onClick={() => void list.refetch()}>
                Try again
              </button>
            </div>
          ) : (
            <>
              <ul className="results" id={listId} role="listbox" aria-label="Customers" aria-busy={list.isFetching || undefined}>
                {list.isLoading &&
                  [0, 1, 2].map((n) => (
                    <li key={n} aria-hidden="true">
                      <div className="skeleton" style={{ blockSize: 56 }} />
                    </li>
                  ))}
                {results.map((c, i) => (
                  <li key={c.id} role="none">
                    <button
                      type="button"
                      id={`${id}-opt-${i}`}
                      role="option"
                      aria-selected={i === active}
                      aria-disabled={staleRows || undefined}
                      disabled={staleRows}
                      className={`result${i === active ? " result--active" : ""}`}
                      onMouseEnter={() => setActive(i)}
                      onClick={() => choose(c)}
                    >
                      <span className="result__name">{c.display_name}</span>
                      <span className="result__meta num">{c.contacts[0]?.phone_normalized ?? "No phone"}</span>
                    </button>
                  </li>
                ))}
              </ul>

              {!list.isLoading && results.length === 0 && (
                <p className="picker__none" role="status">
                  {query ? "No customer found." : "No customers yet."}
                </p>
              )}

              {pages > 1 && (
                <div className="picker__pages">
                  <button
                    type="button"
                    className="btn btn--quiet btn--sm"
                    disabled={page <= 1 || list.isFetching}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    Back
                  </button>
                  <span className="picker__count num">
                    {page} of {pages}
                  </span>
                  <button
                    type="button"
                    className="btn btn--quiet btn--sm"
                    disabled={page >= pages || list.isFetching}
                    onClick={() => setPage((p) => p + 1)}
                  >
                    More
                  </button>
                </div>
              )}

              {/* Always offered, even when there are matches: a same name can be a different person. */}
              <div className="picker__actions">
                <button
                  type="button"
                  id={`${id}-opt-${results.length}`}
                  role="option"
                  aria-selected={active === results.length}
                  className={`picker__add${active === results.length ? " picker__add--active" : ""}`}
                  onMouseEnter={() => setActive(results.length)}
                  onClick={() => setAdding(true)}
                >
                  <span aria-hidden="true">+</span> {addLabel}
                </button>
                <button type="button" className="picker__guest" onClick={() => { onGuest(); setOpen(false); }}>
                  Continue as guest
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <p className="field__hint" id={`${id}-hint`}>
        Two people can share a phone number, so check the name.
      </p>
    </div>
  );
}
