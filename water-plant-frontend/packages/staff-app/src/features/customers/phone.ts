/**
 * Same rules as the backend `common/phone.normalize_phone`, so the form can say "Enter a valid phone
 * number" before sending. The server still checks. Matching numbers never merge customers.
 */
export function normalizePhone(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) digits = `92${digits.slice(1)}`;
  else if (digits.length === 10 && digits.startsWith("3")) digits = `92${digits}`;
  return digits ? `+${digits}` : "";
}

export function isValidPhone(raw: string): boolean {
  const n = normalizePhone(raw).length - 1;
  return n >= 10 && n <= 15;
}

/** "+923001234567" -> "0300 1234567" for Pakistani mobiles; other numbers stay as stored. */
export function displayPhone(normalized: string | undefined): string {
  if (!normalized) return "";
  const m = /^\+92(3\d{2})(\d{7})$/.exec(normalized);
  return m ? `0${m[1]} ${m[2]}` : normalized;
}
