/** Red note under a field. It is linked to the input with aria-describedby, so screen readers read it too. */
export function FieldError({ id, children }: Readonly<{ id: string; children?: string | null | undefined }>) {
  if (!children) return null;
  return (
    <p className="field__error" id={id}>
      {children}
    </p>
  );
}

/** Joins describedby ids and drops the empty ones. */
export function describedBy(...ids: (string | false | null | undefined)[]): string | undefined {
  return ids.filter(Boolean).join(" ") || undefined;
}
