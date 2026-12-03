import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError, OutcomeUnknownError, type Api, type InvoiceDto } from "@wp/api-client";
import { StaffServicesProvider } from "../../services";
import { BillsScreen } from "./BillsScreen";

const bill = (over: Partial<InvoiceDto>): InvoiceDto => ({
  id: "i1",
  document_number: "INV-0000001",
  issued_at: "2026-11-28T09:00:00Z",
  customer: "c1",
  customer_name: "Ahmed Household",
  currency: "PKR",
  total: "600.00",
  net_due: "600.00",
  allocated: "0.00",
  outstanding: "600.00",
  status: "UNPAID",
  can_message: true,
  lines: [],
  ...over,
});

const PAID = bill({ id: "i2", document_number: "INV-0000002", status: "PAID", allocated: "600.00", outstanding: "0.00" });

function setup(rows: InvoiceDto[], opts: { canMessage?: boolean; sendBillNotice?: Api["sendBillNotice"] } = {}) {
  const invoices = vi.fn(async (q: { status?: string; q?: string } = {}) => {
    let out = rows;
    if (q.status === "UNPAID") out = rows.filter((r) => r.status !== "PAID");
    if (q.status === "PAID") out = rows.filter((r) => r.status === "PAID");
    if (q.q) out = out.filter((r) => r.document_number.includes(q.q!) || r.customer_name.toLowerCase().includes(q.q!.toLowerCase()));
    return { count: out.length, next: null, previous: null, results: out };
  });
  const sendBillNotice = opts.sendBillNotice ?? vi.fn().mockResolvedValue({ invoice_id: "i1", kind: "UNPAID", requested: true });
  const api = { invoices, sendBillNotice } as unknown as Api;
  let n = 0;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <StaffServicesProvider services={{ api, newOperationId: () => `op-${++n}` }}>
        <BillsScreen canMessage={opts.canMessage ?? true} />
      </StaffServicesProvider>
    </QueryClientProvider>,
  );
  return { invoices, sendBillNotice };
}

describe("BillsScreen", () => {
  it("opens on bills that are not paid and shows what is left", async () => {
    const { invoices } = setup([bill({}), PAID]);
    expect(await screen.findByText("Ahmed Household")).toBeInTheDocument();
    expect(screen.getByText("PKR 600.00 left")).toBeInTheDocument();
    expect(screen.getByText("Not paid")).toBeInTheDocument();
    expect(invoices).toHaveBeenCalledWith(expect.objectContaining({ status: "UNPAID", page: 1 }));
    expect(screen.queryByText("INV-0000002")).not.toBeInTheDocument();
  });

  it("asks an unpaid customer to pay, and confirms the message was sent", async () => {
    const user = userEvent.setup();
    const { sendBillNotice } = setup([bill({})]);
    await user.click(await screen.findByRole("button", { name: "Ask them to pay" }));
    await waitFor(() => expect(sendBillNotice).toHaveBeenCalledTimes(1));
    expect(sendBillNotice).toHaveBeenCalledWith("i1", { operation_id: "op-1", kind: "UNPAID" });
    expect(await screen.findByText("Message sent to Ahmed Household.")).toBeInTheDocument();
  });

  it("tells a paid customer their bill is paid", async () => {
    const user = userEvent.setup();
    const { sendBillNotice } = setup([PAID]);
    await user.click(screen.getByRole("button", { name: "Already paid" }));
    await user.click(await screen.findByRole("button", { name: "Tell them it is paid" }));
    await waitFor(() => expect(sendBillNotice).toHaveBeenCalledWith("i2", { operation_id: "op-1", kind: "PAID" }));
  });

  it("a repeated click keeps one operation id, so the customer is not messaged twice", async () => {
    const user = userEvent.setup();
    let resolve: (v: unknown) => void = () => {};
    const sendBillNotice = vi.fn(() => new Promise((r) => (resolve = r)));
    setup([bill({})], { sendBillNotice: sendBillNotice as unknown as Api["sendBillNotice"] });
    await user.dblClick(await screen.findByRole("button", { name: "Ask them to pay" }));
    expect(sendBillNotice).toHaveBeenCalledTimes(1);
    resolve({ invoice_id: "i1", kind: "UNPAID", requested: true });
  });

  it("a lost reply says so and the retry reuses the same id", async () => {
    const user = userEvent.setup();
    const sendBillNotice = vi
      .fn()
      .mockRejectedValueOnce(new OutcomeUnknownError())
      .mockResolvedValueOnce({ invoice_id: "i1", kind: "UNPAID", requested: true });
    setup([bill({})], { sendBillNotice });
    await user.click(await screen.findByRole("button", { name: "Ask them to pay" }));
    expect(await screen.findByText(/It will not send twice/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ask them to pay" }));
    await waitFor(() => expect(sendBillNotice).toHaveBeenCalledTimes(2));
    expect(sendBillNotice.mock.calls[1]![1]).toEqual({ operation_id: "op-1", kind: "UNPAID" });
  });

  it("a bill paid by someone else in the meantime is explained, not sent", async () => {
    const user = userEvent.setup();
    const sendBillNotice = vi
      .fn()
      .mockRejectedValue(new ApiError({ status: 409, code: "BILL_ALREADY_PAID", message: "Already paid." }));
    setup([bill({})], { sendBillNotice });
    await user.click(await screen.findByRole("button", { name: "Ask them to pay" }));
    expect(await screen.findByText("This bill is already paid. The list is updated.")).toBeInTheDocument();
  });

  it("a guest bill has nobody to message", async () => {
    setup([bill({ can_message: false, customer_name: "Walk-in customer" })]);
    expect(await screen.findByText("Guest sale. Nobody to message.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ask them to pay/ })).not.toBeInTheDocument();
  });

  it("without permission there are no message buttons", async () => {
    setup([bill({})], { canMessage: false });
    await screen.findByText("Ahmed Household");
    expect(screen.queryByRole("button", { name: /Ask them to pay/ })).not.toBeInTheDocument();
  });

  it("searches by bill number on the server", async () => {
    const user = userEvent.setup();
    const { invoices } = setup([bill({}), bill({ id: "i3", document_number: "INV-0000003", customer_name: "Sara" })]);
    await screen.findByText("Ahmed Household");
    await user.type(screen.getByLabelText(/Find a bill/), "INV-0000003");
    await waitFor(() => expect(invoices).toHaveBeenLastCalledWith(expect.objectContaining({ q: "INV-0000003" })));
    expect(await screen.findByText("Sara")).toBeInTheDocument();
  });

  it("an empty list tells the user what it means", async () => {
    setup([PAID]);
    expect(await screen.findByText("Everyone has paid.")).toBeInTheDocument();
  });
});
