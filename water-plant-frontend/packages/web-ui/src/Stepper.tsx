export interface StepperProps {
  id: string;
  label: string;
  /** Used in the button names, for example "quantity" gives "Increase quantity". */
  noun: string;
  value: string;
  onChange: (next: string) => void;
  hint?: string;
  /** Shown under the field in red, and announced. Keeps the typed value. */
  error?: string | null;
  required?: boolean;
  min?: number;
  max?: number;
  decimal?: boolean;
}

/** A typed number field with large - and + buttons, for fast counter entry on touch or mouse. */
export function Stepper({ id, label, noun, value, onChange, hint, error, required, min = 0, max, decimal = false }: StepperProps) {
  const current = Number(value) || 0;
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;

  function step(delta: number) {
    let next = current + delta;
    if (next < min) next = min;
    if (max !== undefined && next > max) next = max;
    onChange(String(Number(next.toFixed(3))));
  }

  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
        {required && <RequiredTag />}
      </label>
      <div className="stepper">
        <button
          type="button"
          className="stepper__btn"
          aria-label={`Decrease ${noun}`}
          onClick={() => step(-1)}
          disabled={current <= min}
        >
          <span aria-hidden="true">−</span>
        </button>
        <input
          id={id}
          className="stepper__input"
          inputMode={decimal ? "decimal" : "numeric"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // Arrow keys step the value, like a native number field.
            if (e.key === "ArrowUp") (e.preventDefault(), step(1));
            if (e.key === "ArrowDown") (e.preventDefault(), step(-1));
          }}
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          autoComplete="off"
        />
        <button
          type="button"
          className="stepper__btn"
          aria-label={`Increase ${noun}`}
          onClick={() => step(1)}
          disabled={max !== undefined && current >= max}
        >
          <span aria-hidden="true">+</span>
        </button>
      </div>
      {error && (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      )}
      {hint && (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      )}
    </div>
  );
}

/** Visible "Required" mark next to a label. Screen readers get it from the label text too. */
export function RequiredTag() {
  return <span className="req">Required</span>;
}
