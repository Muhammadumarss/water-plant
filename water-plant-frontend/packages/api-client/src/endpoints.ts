import type { Transport } from "./transport";
import type {
  AccountSummaryDto,
  CashShiftDto,
  CompleteSaleInput,
  CreateCustomerInput,
  CustomerDto,
  MeDto,
  NotificationDto,
  Paginated,
  PublicProductDto,
  SaleResultDto,
  TillDto,
} from "./types";
import type { BillNoticeInput, InvoiceDto } from "./types";

/** Typed wrappers over endpoints that exist in the backend urls.py today. */
export function createApi(t: Transport) {
  return {
    csrf: () => t.request<{ csrf_token: string }>({ path: "/auth/web/csrf" }),
    login: (username: string, password: string) =>
      t.request<MeDto>({ method: "POST", path: "/auth/web/login", body: { username, password } }),
    logout: () => t.request<void>({ method: "POST", path: "/auth/web/logout" }),
    me: () => t.request<MeDto>({ path: "/me" }),
    /** Server-side search by name or phone, one page at a time. An empty `q` lists all customers A to Z. */
    searchCustomers: (q: string, opts: { page?: number; pageSize?: number; signal?: AbortSignal } = {}) =>
      t.request<Paginated<CustomerDto>>({
        path: "/customers",
        query: { q, page: opts.page && opts.page > 1 ? opts.page : undefined, page_size: opts.pageSize ?? 20 },
        ...(opts.signal ? { signal: opts.signal } : {}),
      }),
    /**
     * Basic customer record: name, optional phone and address. Never a login account. The operation id
     * makes a double click or a retry after a lost response return the same customer, not a second one.
     */
    createCustomer: (input: CreateCustomerInput) =>
      t.request<CustomerDto>({ method: "POST", path: "/customers", body: input, idempotencyKey: input.operation_id }),
    accountSummary: (customerId: string) =>
      t.request<AccountSummaryDto>({ path: `/customers/${customerId}/account-summary` }),
    // Staff `/products` has no price. `/public/products` carries price and price_version. See gap G-04.
    products: () => t.request<PublicProductDto[]>({ path: "/public/products" }),
    tills: () => t.request<{ results: TillDto[] }>({ path: "/cash-shifts/tills" }),
    openShift: (cashAccountId: string, openingFloat: string) =>
      t.request<CashShiftDto>({
        method: "POST",
        path: "/cash-shifts/open",
        body: { cash_account_id: cashAccountId, opening_float: openingFloat },
      }),
    completeSale: (input: CompleteSaleInput) =>
      t.request<SaleResultDto>({
        method: "POST",
        path: "/sales/complete",
        body: input,
        idempotencyKey: input.operation_id,
      }),
    /** Bills, newest first. `status: "UNPAID"` means anything not fully paid. */
    invoices: (opts: { status?: string; q?: string; page?: number; pageSize?: number; signal?: AbortSignal } = {}) =>
      t.request<Paginated<InvoiceDto>>({
        path: "/invoices",
        query: {
          status: opts.status,
          q: opts.q || undefined,
          page: opts.page && opts.page > 1 ? opts.page : undefined,
          page_size: opts.pageSize ?? 20,
        },
        ...(opts.signal ? { signal: opts.signal } : {}),
      }),
    /**
     * Ask the system to tell the customer a bill is paid, or still unpaid. One message on the
     * customer's own channel. The server refuses a notice that does not match the bill's state.
     */
    sendBillNotice: (invoiceId: string, input: BillNoticeInput) =>
      t.request<{ invoice_id: string; kind: string; requested: boolean }>({
        method: "POST",
        path: `/invoices/${invoiceId}/notices`,
        body: input,
        idempotencyKey: input.operation_id,
      }),
    /** Message history is paged; `problem` is filtered by the server so old failures are not hidden. */
    notifications: (opts: { problem?: boolean; page?: number; pageSize?: number; signal?: AbortSignal } = {}) =>
      t.request<Paginated<NotificationDto>>({
        path: "/notifications",
        query: {
          problem: opts.problem ? "true" : undefined,
          page: opts.page && opts.page > 1 ? opts.page : undefined,
          page_size: opts.pageSize ?? 20,
        },
        ...(opts.signal ? { signal: opts.signal } : {}),
      }),
    /** Only FAILED or UNKNOWN messages. The backend puts it back in the queue (HTTP 202). */
    retryNotification: (id: string) =>
      t.request<NotificationDto>({ method: "POST", path: `/notifications/${id}/retry` }),
  };
}

export type Api = ReturnType<typeof createApi>;
