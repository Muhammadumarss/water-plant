import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError, OutcomeUnknownError, type Api, type SaleResultDto } from "@wp/api-client";
import { StaffServicesProvider } from "../../services";
import { SaleScreen } from "./SaleScreen";

const money = (amount: string) => ({ amount, currency: "PKR" });

const customer = {
  id: "c1",
  display_name: "Ali Traders",
  customer_type: "retail",
  credit_limit: "0.00",
  is_active: true,
  version: 1,
  contacts: [{ id: "k1", phone_normalized: "+923001234567", label: "main", is_primary: true, verified_at: null }],
};

const before = {
  customer_id: "c1",
  as_of: "2026-11-16T10:00:00Z",
  dues: money("0.00"),
  deposit_balance: money("1000.00"),
  advance_credit: money("0.00"),
  credit_limit: money("0.00"),
  bottle_holdings: [{ container_type_id: "ct1", container_type: "19L bottle", quantity: "2", unit: "bottle" }],
};

/** Backend-calculated result for the reference fixture. The UI must present it, not recompute it. */
const result: SaleResultDto = {
  handover_id: "h1",
  receipt_reference: "INV-0001",
  invoice: { id: "i1", document_number: "INV-0001", total: money("300.00"), paid: money("300.00"), outstanding: money("0.00") },
  payment: {
    id: "p1",
    receipt_number: "RCP-0001",
    method: "CASH",
    received: money("800.00"),
    change_due: money("200.00"),
    allocated_to_invoice: money("300.00"),
    allocated_to_deposit: money("500.00"),
    unallocated_advance: money("0.00"),
  },
  change_due: money("200.00"),
  deposit_collected: money("500.00"),
  account_summary: {
    ...before,
    deposit_balance: money("1500.00"),
    bottle_holdings: [{ container_type_id: "ct1", container_type: "19L bottle", quantity: "3", unit: "bottle" }],
  },
};

function setup(completeSale: Api["completeSale"]) {
  const api = {
    searchCustomers: vi.fn().mockResolvedValue({ count: 1, next: null, previous: null, results: [customer] }),
    accountSummary: vi.fn().mockResolvedValue(before),
    products: vi.fn().mockResolvedValue([
      { id: "p1", name: "19L refill", name_ur: "", sale_mode: "REFILL", unit: "bottle", price: money("100.00"), price_version: 4 },
    ]),
    completeSale,
  } as unknown as Api;
  let n = 0;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <StaffServicesProvider services={{ api, newOperationId: () => `op-${++n}` }}>
        <SaleScreen cashShiftId="shift-1" />
      </StaffServicesProvider>
    </QueryClientProvider>,
  );
  return { api };
}

async function fillReferenceSale(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByRole("combobox", { name: "Customer" }), "Ali");
  await user.click(await screen.findByRole("option", { name: /Ali Traders/ }));
  await screen.findByTestId("bal-deposit");
  await user.click(await screen.findByRole("button", { name: /19L refill/ }));
  const qty = screen.getByLabelText(/^How many/);
  await user.clear(qty);
  await user.type(qty, "3");
  await user.clear(screen.getByLabelText("Empty bottles returned"));
  await user.type(screen.getByLabelText("Empty bottles returned"), "2");
  await user.clear(screen.getByLabelText(/Bottle deposit/));
  await user.type(screen.getByLabelText(/Bottle deposit/), "500");
  await user.type(screen.getByLabelText(/Cash received/), "1000");
}

describe("SaleScreen", () => {
  it("shows the four balances separately, with bottles as a count", async () => {
    const user = userEvent.setup();
    setup(vi.fn());
    await user.type(screen.getByRole("combobox", { name: "Customer" }), "Ali");
    await user.click(await screen.findByRole("option", { name: /Ali Traders/ }));
    expect(await screen.findByTestId("bal-dues")).toHaveTextContent("PKR 0.00");
    expect(screen.getByTestId("bal-deposit")).toHaveTextContent("PKR 1,000.00");
    expect(screen.getByTestId("bal-advance")).toHaveTextContent("PKR 0.00");
    expect(screen.getByTestId("bal-bottles")).toHaveTextContent("2 bottle");
  });

  it("previews change 200 for the reference sale and labels it not final", async () => {
    const user = userEvent.setup();
    setup(vi.fn());
    await fillReferenceSale(user);
    expect(screen.getAllByText(/Not saved yet/).length).toBeGreaterThan(0);
    const dd = screen.getAllByRole("definition").map((n) => n.textContent);
    expect(dd).toContain("PKR 800.00");
    expect(dd).toContain("PKR 200.00");
  });

  it("double click posts exactly one command, then shows the server result", async () => {
    const user = userEvent.setup();
    const completeSale = vi.fn().mockResolvedValue(result);
    setup(completeSale);
    await fillReferenceSale(user);
    const button = screen.getByRole("button", { name: "Save sale" });
    await user.dblClick(button);

    await screen.findByRole("heading", { name: "Sale saved" });
    expect(completeSale).toHaveBeenCalledTimes(1);
    const sent = completeSale.mock.calls[0]![0];
    expect(sent.operation_id).toBe("op-1");
    expect(sent.payment).toMatchObject({ tendered_amount: "1000", apply_amount: "800.00" });
    expect(sent.lines[0]).toMatchObject({ quantity: "3", accepted_price_version: 4 });
    expect(sent.bottle_returns).toEqual([{ container_type_id: "ct1", quantity: 2 }]);

    // Server-backed balances after the sale
    expect(screen.getAllByTestId("bal-deposit").at(-1)).toHaveTextContent("PKR 1,500.00");
    expect(screen.getAllByTestId("bal-bottles").at(-1)).toHaveTextContent("3 bottle");
    expect(screen.getAllByTestId("bal-dues").at(-1)).toHaveTextContent("PKR 0.00");
  });

  it("a timeout leaves the sale UNKNOWN; retry replays the identical id and payload", async () => {
    const user = userEvent.setup();
    const completeSale = vi
      .fn()
      .mockRejectedValueOnce(new OutcomeUnknownError())
      .mockResolvedValueOnce(result);
    setup(completeSale);
    await fillReferenceSale(user);
    await user.click(screen.getByRole("button", { name: "Save sale" }));

    await screen.findByText(/do not know if this sale was saved/i);
    // The completion button is locked while unresolved: no replacement sale is possible.
    expect(screen.getByRole("button", { name: "Save sale" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /check again/i }));
    await screen.findByRole("heading", { name: "Sale saved" });

    expect(completeSale).toHaveBeenCalledTimes(2);
    expect(completeSale.mock.calls[1]![0]).toEqual(completeSale.mock.calls[0]![0]);
    expect(completeSale.mock.calls[1]![0].operation_id).toBe("op-1");
  });

  it("a known rejection keeps the inputs and a new submit gets a NEW operation id", async () => {
    const user = userEvent.setup();
    const completeSale = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError({ status: 409, code: "PRICE_CHANGED", message: "Prices changed. Please reconfirm.", requestId: "req-9" }),
      )
      .mockResolvedValueOnce(result);
    setup(completeSale);
    await fillReferenceSale(user);
    await user.click(screen.getByRole("button", { name: "Save sale" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Sale not saved");
    expect(alert).toHaveTextContent("req-9");
    expect(screen.queryByRole("heading", { name: "Sale saved" })).not.toBeInTheDocument();

    // Inputs stay editable and keep their values; pressing Save again is a new intent.
    expect(screen.getByLabelText(/^How many/)).toHaveValue("3");
    expect(screen.getByLabelText(/Cash received/)).toHaveValue("1000");
    await user.click(screen.getByRole("button", { name: "Save sale" }));
    await waitFor(() => expect(completeSale).toHaveBeenCalledTimes(2));
    expect(completeSale.mock.calls[1]![0].operation_id).toBe("op-2");
  });

  it("Save with nothing chosen shows what is missing next to each part and sends nothing", async () => {
    const user = userEvent.setup();
    const completeSale = vi.fn();
    setup(completeSale);
    await user.click(screen.getByRole("button", { name: "Save sale" }));
    expect(screen.getAllByText("Choose a customer.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Choose what the customer is buying.").length).toBeGreaterThan(0);
    expect(screen.getByRole("combobox", { name: "Customer" })).toHaveAttribute("aria-invalid", "true");
    expect(completeSale).not.toHaveBeenCalled();
  });

  it("short cash and too many returned bottles are flagged at the field and block the save", async () => {
    const user = userEvent.setup();
    const completeSale = vi.fn();
    setup(completeSale);
    await user.type(screen.getByRole("combobox", { name: "Customer" }), "Ali");
    await user.click(await screen.findByRole("option", { name: /Ali Traders/ }));
    await screen.findByTestId("bal-deposit");
    await user.click(await screen.findByRole("button", { name: /19L refill/ }));
    await user.type(screen.getByLabelText(/Cash received/), "50");
    expect(screen.getByText(/Cash is less than the total/)).toBeInTheDocument();

    const ret = screen.getByLabelText("Empty bottles returned");
    await user.clear(ret);
    await user.type(ret, "5");
    await user.click(screen.getByRole("button", { name: "Save sale" }));
    expect(screen.getByText(/Enter 0 to 2/)).toBeInTheDocument();
    expect(completeSale).not.toHaveBeenCalled();
  });

  it("the keyboard alone can pick a customer: arrow down, then Enter", async () => {
    const user = userEvent.setup();
    setup(vi.fn());
    const q = screen.getByRole("combobox", { name: "Customer" });
    await user.type(q, "Ali");
    await screen.findByRole("option", { name: /Ali Traders/ });
    await user.keyboard("{ArrowDown}{Enter}");
    expect(await screen.findByText("Ali Traders", { selector: ".who__name" })).toBeInTheDocument();
  });

  it("New sale clears the form without reloading the page", async () => {
    const user = userEvent.setup();
    setup(vi.fn().mockResolvedValue(result));
    await fillReferenceSale(user);
    await user.click(screen.getByRole("button", { name: "Save sale" }));
    await screen.findByRole("heading", { name: "Sale saved" });
    await user.click(screen.getByRole("button", { name: "New sale" }));
    expect(screen.getByRole("combobox", { name: "Customer" })).toHaveValue("");
    expect(screen.getByRole("heading", { name: "Sale slip" })).toBeInTheDocument();
  });
});
