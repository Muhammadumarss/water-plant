/**
 * INTERIM DTOs hand-written from the backend serializers because the OpenAPI export has not been
 * produced yet (see docs/frontend-contract-gaps.md, gap G-01). Replace with generated types from
 * `pnpm gen:api`, then delete this file. Do not extend it.
 */
export interface MoneyDto {
  amount: string;
  currency: string;
}

export interface MeDto {
  user_id: string;
  username: string;
  full_name: string;
  role: string;
  capabilities: string[];
  business: { id: string; name: string; currency: string; timezone: string };
  device_id: string | null;
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export interface CustomerContactDto {
  id: string;
  phone_normalized: string;
  label: string;
  is_primary: boolean;
  verified_at: string | null;
}

export interface CustomerDto {
  id: string;
  display_name: string;
  customer_type: string;
  credit_limit: string;
  is_active: boolean;
  version: number;
  contacts: CustomerContactDto[];
}

export interface BottleHoldingDto {
  container_type_id: string;
  container_type: string;
  quantity: string;
  unit: string;
}

/** Four separate positions. Never blended into one wallet. */
export interface AccountSummaryDto {
  customer_id: string;
  as_of: string;
  dues: MoneyDto;
  deposit_balance: MoneyDto;
  advance_credit: MoneyDto;
  credit_limit: MoneyDto;
  bottle_holdings: BottleHoldingDto[];
}

export interface PublicProductDto {
  id: string;
  name: string;
  name_ur: string;
  sale_mode: string;
  unit: string;
  price: MoneyDto | null;
  price_version: number | null;
}

export interface CashShiftDto {
  id: string;
  cash_account_id: string;
  status: string;
  opened_at: string;
  opening_float: string;
  expected_close: string | null;
  counted_close: string | null;
  variance: string | null;
}

/** GET /cash-shifts/tills row. `open_shift.id` is only given when the shift is the caller's own. */
export interface TillDto {
  id: string;
  name: string;
  open_shift: { id: string | null; mine: boolean; cashier_name: string; opened_at: string } | null;
}

export interface SaleLineInput {
  product_id: string;
  quantity: string;
  accepted_price_version?: number | null;
}

export interface BottleReturnInput {
  container_type_id: string;
  quantity: number;
  damaged_quantity?: number;
}

export interface CreateCustomerInput {
  operation_id: string;
  display_name: string;
  phones: string[];
  address?: { line1: string };
}

export interface CompleteSaleInput {
  operation_id: string;
  /** null = guest sale: refills paid in full now. No customer record is made. */
  customer_id: string | null;
  cash_shift_id: string;
  lines: SaleLineInput[];
  bottle_returns: BottleReturnInput[];
  payment: {
    method: "CASH";
    tendered_amount: string | null;
    apply_amount: string;
    currency: string;
  } | null;
  unsecured_bottle_loan?: boolean;
}

export interface InvoiceLineDto {
  id: string;
  product_name_snapshot: string;
  unit_snapshot: string;
  quantity: string;
  unit_price: string;
  line_total: string;
}

/** GET /invoices row. Amounts are plain decimal strings; the currency is the business currency. */
export interface InvoiceDto {
  id: string;
  document_number: string;
  issued_at: string;
  customer: string;
  customer_name: string;
  currency: string;
  total: string;
  net_due: string | null;
  allocated: string | null;
  outstanding: string | null;
  status: "UNPAID" | "PARTIAL" | "PAID" | string;
  /** false for a guest sale: there is nobody to message. */
  can_message: boolean;
  lines: InvoiceLineDto[];
}

/** POST /invoices/{id}/notices. PAID says "your bill is paid"; UNPAID asks for payment. */
export interface BillNoticeInput {
  operation_id: string;
  kind: "PAID" | "UNPAID";
}

/** GET /notifications row. `customer` is the customer id; `customer_name` and `recipient` are read-only extras. */
export interface NotificationDto {
  id: string;
  customer: string;
  customer_name: string;
  recipient: string;
  purpose: string;
  channel: "WHATSAPP" | "SMS" | "NONE" | string;
  language: string;
  state: string;
  state_reason: string;
  created_at: string;
  updated_at: string;
}

export interface SaleResultDto {
  handover_id: string;
  receipt_reference: string | null;
  invoice: { id: string; document_number: string; total: MoneyDto; paid: MoneyDto; outstanding: MoneyDto } | null;
  payment: {
    id: string;
    receipt_number: string;
    method: string;
    received: MoneyDto;
    change_due: MoneyDto;
    allocated_to_invoice: MoneyDto;
    allocated_to_deposit: MoneyDto;
    unallocated_advance: MoneyDto;
  } | null;
  change_due: MoneyDto;
  deposit_collected: MoneyDto;
  /** null for a guest sale. */
  account_summary: AccountSummaryDto | null;
  guest?: boolean;
}
