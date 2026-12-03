import Decimal from "decimal.js";

/** Money is always a decimal string. These helpers are PREVIEW-ONLY; Django posts final totals. */
export type MoneyString = string;

export interface Money {
  amount: MoneyString;
  currency: string;
}

const MONEY_RE = /^-?\d+(\.\d{1,2})?$/;

export function isMoneyString(value: string): boolean {
  return MONEY_RE.test(value.trim());
}

export function toDecimal(value: string): Decimal {
  if (!/^-?\d+(\.\d+)?$/.test(value.trim())) {
    throw new Error(`Invalid decimal string: ${value}`);
  }
  return new Decimal(value.trim());
}

export function formatMoneyString(value: Decimal): MoneyString {
  return value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function addMoney(a: MoneyString, b: MoneyString): MoneyString {
  return formatMoneyString(toDecimal(a).plus(toDecimal(b)));
}

export function subtractMoney(a: MoneyString, b: MoneyString): MoneyString {
  return formatMoneyString(toDecimal(a).minus(toDecimal(b)));
}

export function multiplyMoney(unit: MoneyString, qty: string): MoneyString {
  return formatMoneyString(toDecimal(unit).times(toDecimal(qty)));
}

/** Preview of change owed: tendered - applied. Never negative. Server value is authoritative. */
export function previewChange(tendered: MoneyString, applied: MoneyString): MoneyString {
  const diff = toDecimal(tendered).minus(toDecimal(applied));
  return formatMoneyString(diff.isNegative() ? new Decimal(0) : diff);
}

/** Display with grouping. Currency stays PKR; digits stay Latin so IDs/phones/money do not reorder. */
export function displayMoney(money: Money, locale = "en-PK"): string {
  const n = Number(toDecimal(money.amount).toFixed(2));
  const grouped = new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    numberingSystem: "latn",
  }).format(n);
  return `${money.currency} ${grouped}`;
}
