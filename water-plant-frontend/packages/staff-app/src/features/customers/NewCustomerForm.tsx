import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiError, OutcomeUnknownError, type CustomerDto } from "@wp/api-client";
import { FieldError, RequiredTag, describedBy } from "@wp/web-ui";
import { useStaffServices } from "../../services";
import { NO_CONNECTION, fieldError, friendlyCode } from "../../text";

export interface NewCustomerFormProps {
  /** Whatever the cashier already typed in the search box. */
  initialName: string;
  /** Customers already matching that text, shown as "is it one of these?" before saving. */
  similar: CustomerDto[];
  onSaved: (customer: CustomerDto) => void;
  onCancel: () => void;
}

/**
 * Add a customer without leaving the sale. Name only is enough. The operation id is minted once
 * per attempt, so a double click or a retry after a lost reply cannot make two customers.
 */
export function NewCustomerForm({ initialName, similar, onSaved, onCancel }: Readonly<NewCustomerFormProps>) {
  const { api, newOperationId } = useStaffServices();
  const qc = useQueryClient();
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [tried, setTried] = useState(false);
  // Kept across retries so the same attempt can never create a second customer.
  const operationId = useRef<string | null>(null);

  const save = useMutation({
    mutationFn: (input: Parameters<typeof api.createCustomer>[0]) => api.createCustomer(input),
    onSuccess: (customer) => {
      operationId.current = null;
      // The new customer must be findable at once, here and on every other screen.
      void qc.invalidateQueries({ queryKey: ["customers"] });
      onSaved(customer);
    },
  });

  const serverFields = save.error instanceof ApiError ? save.error.fields : undefined;
  const nameErr = tried && !name.trim() ? "Enter the customer's name." : fieldError(serverFields, "display_name");
  // 10 to 16 digits, the same range the server accepts. Spaces, dashes and +92 are fine.
  const digits = phone.replace(/\D/g, "");
  const phoneErr =
    tried && phone.trim() && (digits.length < 10 || digits.length > 16)
      ? "Enter a valid phone number, like 0300 1234567."
      : fieldError(serverFields, "phones");

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTried(true);
    if (save.isPending) return;
    if (!name.trim() || (phone.trim() && (digits.length < 10 || digits.length > 16))) return;
    operationId.current ??= newOperationId();
    save.mutate({
      operation_id: operationId.current,
      display_name: name.trim(),
      phones: phone.trim() ? [phone.trim()] : [],
      ...(address.trim() ? { address: { line1: address.trim() } } : {}),
    });
  }

  const unknown = save.error instanceof OutcomeUnknownError;
  const failed = !!save.error;

  return (
    <form className="newcust" onSubmit={submit} noValidate aria-labelledby="newcust-h">
      <div className="newcust__head">
        <h3 className="newcust__title" id="newcust-h">
          New customer
        </h3>
        <p className="newcust__lead">The name is enough. You can add the rest later.</p>
      </div>

      {similar.length > 0 && (
        <div className="newcust__similar">
          <p className="newcust__similar-title">Already in the list. Is it one of these?</p>
          <ul>
            {similar.slice(0, 3).map((c) => (
              <li key={c.id}>
                <button type="button" className="result" onClick={() => onSaved(c)}>
                  <span className="result__name">{c.display_name}</span>
                  <span className="result__meta num">{c.contacts[0]?.phone_normalized ?? "No phone"}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="newcust__similar-note">Same name or phone can still be a different person. Nothing is joined together.</p>
        </div>
      )}

      <div className="field">
        <label className="field__label" htmlFor="nc-name">
          Customer name
          <RequiredTag />
        </label>
        <input
          id="nc-name"
          className="input"
          autoFocus
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={nameErr ? true : undefined}
          aria-describedby={describedBy(nameErr && "nc-name-err")}
        />
        <FieldError id="nc-name-err">{nameErr}</FieldError>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="nc-phone">
          Phone number <span className="opt">Can be empty</span>
        </label>
        <input
          id="nc-phone"
          className="input num"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          placeholder="0300 1234567"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          aria-invalid={phoneErr ? true : undefined}
          aria-describedby={describedBy(phoneErr && "nc-phone-err")}
        />
        <FieldError id="nc-phone-err">{phoneErr}</FieldError>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="nc-addr">
          Address <span className="opt">Can be empty</span>
        </label>
        <input
          id="nc-addr"
          className="input"
          autoComplete="off"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          aria-describedby="nc-addr-hint"
        />
        <p className="field__hint" id="nc-addr-hint">
          Needed only for delivery. You can add it when they ask for one.
        </p>
      </div>

      {failed && (
        <div className="alert alert--error" role="alert">
          <p className="alert__title">Customer not saved.</p>
          <p>
            {unknown
              ? `${NO_CONNECTION} Press Save customer again. It will not make two customers.`
              : save.error instanceof ApiError
                ? friendlyCode(save.error.code, save.error.message)
                : "Try again."}
          </p>
          <p>Your entries are kept.</p>
        </div>
      )}

      <div className="newcust__actions">
        <button type="submit" className="btn btn--primary" disabled={save.isPending}>
          {save.isPending ? "Saving…" : "Save customer"}
        </button>
        <button type="button" className="btn btn--quiet" onClick={onCancel} disabled={save.isPending}>
          Cancel
        </button>
      </div>
    </form>
  );
}
