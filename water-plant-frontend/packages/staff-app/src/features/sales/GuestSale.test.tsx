import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Api, CustomerDto, SaleResultDto } from "@wp/api-client";
import { StaffServicesProvider } from "../../services";
import { SaleScreen } from "./SaleScreen";

const money = (amount: string) => ({ amount, currency: "PKR" });

const customer: CustomerDto = {
  id: "c1",
  display_name: "Ahmed Household",
  customer_type: "INDIVIDUAL",
  credit_limit: "0.00",
  is_active: true,
  version: 1,
  contacts: [{ id: "k1", phone_normalized: "+923001234567", label: "", is_primary: true, verified_at: null }],
};

const summary = {
  customer_id: "c1",
  as_of: "2026-11-30T10:00:00Z",
  dues: money("0.00"),
  deposit_balance: money("0.00"),
  advance_credit: money("0.00"),
  credit_limit: money("0.00"),
  bottle_holdings: [{ container_type_id: "ct1", container_type: "19L bottle", quantity: "2", unit: "bottle" }],
};

/** A guest sale: paid in full, no customer record, so no balances come back. */
const guestResult: SaleResultDto = {
  handover_id: "h9",
  receipt_reference: "INV-0009",
  invoice: { id: "i9", document_number: "INV-0009", total: money("160.00"), paid: money("160.00"), outstanding: money("0.00") },
  payment: {
    id: "p9",
    receipt_number: "RCP-0009",
    method: "CASH",
    received: money("200.00"),
    change_due: money("40.00"),
    allocated_to_invoice: money("160.00"),
    allocated_to_deposit: money("0.00"),
    unallocated_advance: money("0.00"),
  },
  change_due: money("40.00"),
  deposit_collected: money("0.00"),
  account_summary: null,
  guest: true,
};

const REFILL = { id: "p1", name: "19L refill", name_ur: "", sale_mode: "REFILL", unit: "refill", price: money("80.00"), price_version: 4 };
const BOTTLE = {
  id: "p2",
  name: "19L water bottle",
  name_ur: "",
  sale_mode: "RETURNABLE_BOTTLE",
  unit: "bottle",
  price: money("100.00"),
  price_version: 2,
};

function setup(completeSale: Api["completeSale"] = vi.fn()) {
  const api = {
    searchCustomers: vi.fn().mockResolvedValue({ count: 1, next: null, previous: null, results: [customer] }),
    accountSummary: vi.fn().mockResolvedValue(summary),
    products: vi.fn().mockResolvedValue([REFILL, BOTTLE]),
    createCustomer: vi.fn(),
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
  return { api, completeSale };
}

const field = () => screen.getByRole("combobox", { name: "Customer" });

async function goGuest(user: ReturnType<typeof userEvent.setup>) {
  await user.click(field());
  await user.click(await screen.findByRole("button", { name: "Continue as guest" }));
}

describe("guest sale", () => {
  it("a refill paid in full goes through with no customer id", async () => {
    const user = userEvent.setup();
    const completeSale = vi.fn().mockResolvedValue(guestResult);
    setup(completeSale);
    await goGuest(user);
    expect(screen.getByText("Guest")).toBeInTheDocument();
    expect(screen.getByText(/No customer record is kept/)).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: /19L refill/ }));
    const qty = screen.getByLabelText(/^How many/);
    await user.clear(qty);
    await user.type(qty, "2");
    await user.type(screen.getByLabelText(/Cash received/), "200");
    await user.click(screen.getByRole("button", { name: "Save sale" }));

    await screen.findByRole("heading", { name: "Sale saved" });
    expect(completeSale).toHaveBeenCalledTimes(1);
    expect(completeSale.mock.calls[0]![0].customer_id).toBeNull();
    // No balances for a guest, and the slip says what kind of sale it was.
    expect(screen.queryByTestId("bal-dues")).not.toBeInTheDocument();
    expect(screen.getByText("Guest sale")).toBeInTheDocument();
  });

  it("asks for a customer when our bottle is being sold, and sends nothing", async () => {
    const user = userEvent.setup();
    const completeSale = vi.fn();
    setup(completeSale);
    await goGuest(user);
    await user.click(await screen.findByRole("button", { name: /19L water bottle/ }));
    await user.type(screen.getByLabelText(/Cash received/), "600");
    await user.click(screen.getByRole("button", { name: "Save sale" }));
    expect(screen.getAllByText("Add a customer to record bottles they will return.").length).toBeGreaterThan(0);
    expect(completeSale).not.toHaveBeenCalled();
  });

  it("a guest cannot pay later or pay short", async () => {
    const user = userEvent.setup();
    const completeSale = vi.fn();
    setup(completeSale);
    await goGuest(user);
    await user.click(await screen.findByRole("button", { name: /19L refill/ }));

    await user.click(screen.getByRole("button", { name: "Save sale" }));
    expect(screen.getAllByText(/Enter the cash a guest is paying/).length).toBeGreaterThan(0);

    await user.type(screen.getByLabelText(/Cash received/), "10");
    expect(screen.getByText(/Take PKR 80.00 from a guest/)).toBeInTheDocument();
    expect(completeSale).not.toHaveBeenCalled();
  });

  it("switching from guest to a customer keeps the items and the cash already entered", async () => {
    const user = userEvent.setup();
    setup();
    await goGuest(user);
    await user.click(await screen.findByRole("button", { name: /19L refill/ }));
    const qty = screen.getByLabelText(/^How many/);
    await user.clear(qty);
    await user.type(qty, "3");
    await user.type(screen.getByLabelText(/Cash received/), "500");

    await user.click(screen.getByRole("button", { name: "Add a customer" }));
    await user.click(await screen.findByRole("option", { name: /Ahmed Household/ }));
    await screen.findByTestId("bal-dues");

    expect(screen.getByLabelText(/^How many/)).toHaveValue("3");
    expect(screen.getByLabelText(/Cash received/)).toHaveValue("500");
    expect(screen.getByRole("button", { name: /19L refill/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("switching from a customer to guest clears the bottles they were returning", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(field());
    await user.click(await screen.findByRole("option", { name: /Ahmed Household/ }));
    await screen.findByTestId("bal-dues");
    const ret = screen.getByLabelText("Empty bottles returned");
    await user.clear(ret);
    await user.type(ret, "2");

    await user.click(screen.getByRole("button", { name: "Change customer" }));
    await user.click(await screen.findByRole("button", { name: "Continue as guest" }));
    await waitFor(() => expect(screen.getByLabelText("Empty bottles returned")).toHaveValue("0"));
    expect(screen.getByText(/A guest cannot return our bottles/)).toBeInTheDocument();
  });

  it("a customer added during the sale is selected and the sale continues", async () => {
    const user = userEvent.setup();
    const added: CustomerDto = { ...customer, id: "c9", display_name: "Bilal", contacts: [] };
    const { api } = setup();
    (api.createCustomer as ReturnType<typeof vi.fn>).mockResolvedValue(added);

    await user.click(await screen.findByRole("button", { name: /19L refill/ }));
    await user.type(screen.getByLabelText(/Cash received/), "80");

    await user.type(field(), "Bilal");
    await user.click(await screen.findByRole("button", { name: /Add .Bilal. as a new customer/ }));
    await user.click(screen.getByRole("button", { name: "Save customer" }));

    expect(await screen.findByText("Bilal", { selector: ".who__name" })).toBeInTheDocument();
    expect(screen.getByText("Customer added.")).toBeInTheDocument();
    // Everything already entered is still there.
    expect(screen.getByLabelText(/Cash received/)).toHaveValue("80");
    expect(screen.getByRole("button", { name: /19L refill/ })).toHaveAttribute("aria-pressed", "true");
  });
});
