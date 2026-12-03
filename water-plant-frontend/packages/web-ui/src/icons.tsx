/** Decorative pictograms. Always paired with text, so they are hidden from assistive tech. */

export function BottleIcon() {
  return (
    <svg className="icon-bottle" viewBox="0 0 16 30" width="14" height="26" aria-hidden="true" focusable="false">
      <rect x="5" y="0" width="6" height="3" rx="1" />
      <path d="M4 4h8v3c0 1.5 3 3 3 7v13a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V14c0-4 3-5.5 3-7z" />
    </svg>
  );
}

export function DropIcon() {
  return (
    <svg className="icon-drop" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
      <path d="M12 2c3 4.2 6 7.4 6 11a6 6 0 0 1-12 0c0-3.6 3-6.8 6-11z" />
    </svg>
  );
}

/** A row of bottle pictograms, so bottles read as a count and never as money. */
export function BottleRow({ count, max = 6 }: { count: number; max?: number }) {
  const shown = Math.max(0, Math.min(count, max));
  return (
    <span className="bottles" aria-hidden="true">
      {Array.from({ length: shown }, (_, i) => (
        <BottleIcon key={i} />
      ))}
      {count > max && <span className="bottles__more">+{count - max}</span>}
    </span>
  );
}

export function BrandMark() {
  return (
    <svg className="brand__mark" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="8" fill="#1760a8" />
      <rect x="13" y="4" width="6" height="3" rx="1" fill="#fff" />
      <path d="M12 8.5h8v2.5c0 1 2.5 2 2.5 5.5V25a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 9.5 25v-8.5C9.5 13 12 12 12 11z" fill="#fff" />
      <path d="M9.5 21.5c1.7-1.4 3.2-1.4 4.8 0s3.1 1.4 4.8 0 2.6-1.1 3.4 0V25a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 9.5 25z" fill="#0b7a76" />
    </svg>
  );
}
