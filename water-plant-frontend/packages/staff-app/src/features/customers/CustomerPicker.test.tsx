import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError, OutcomeUnknownError, type Api, type CustomerDto } from "@wp/api-client";
import { StaffServicesProvider } from "../../services";
import { CustomerPicker } from "./CustomerPicker";

const person = (id: string, name: string, phone?: string): CustomerDto => ({
  id,
  display_name: name,
  customer_type: "INDIVIDUAL",
  credit_limit: "0.00",
  is_active: true,
  version: 1,
  contacts: phone ? [{ id: `k-${id}`, phone_normalized: phone, label: "", is_primary: true, verified_at: null }] : [],
});

const AHMED = person("c1", "Ahmed Household", "+923001234567");
const AHMED2 = person("c2", "Ahmed Khan", "+923009999999");

function setup(opts: {
  pages?: CustomerDto[][];
  createCustomer?: Api["createCustomer"];
  onChange?: (c: CustomerDto | null) => void;
  onGuest?: () => void;
} = {}) {
  const pages = opts.pages ?? [[AHMED, AHMED2]];
  const searchCustomers = vi.fn(async (q: string, o: { page?: number } = {}) => {
    const all = pages.flat();
    const matched = q ? all.filter((c) => c.display_name.toLowerCase().includes(q.toLowerCase()) || c.contacts[0]?.phone_normalized.includes(q)) : all;
    const page = pages[(o.page ?? 1) - 1] ?? [];
    return { count: q ? matched.length : all.length, next: null, previous: null, results: q ? matched : page };
  });
  const api = { searchCustomers, createCustomer: opts.createCustomer ?? vi.fn() } as unknown as Api;
  const onChange = opts.onChange ?? vi.fn();
  const onGuest = opts.onGuest ?? vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  let n = 0;
  render(
    <QueryClientProvider client={qc}>
      <StaffServicesProvider services={{ api, newOperationId: () => `op-${++n}` }}>
        <CustomerPicker value={null} onChange={onChange} guest={false} onGuest={onGuest} />
      </StaffServicesProvider>
    </QueryClientProvider>,
  );
  return { api, searchCustomers, onChange, onGuest };
}

const field = () => screen.getByRole("combobox", { name: "Customer" });

describe("CustomerPicker", () => {
  it("shows customers as soon as the field opens, before anything is typed", async () => {
    const { searchCustomers } = setup();
    await userEvent.setup().click(field());
    expect(await screen.findByRole("option", { name: /Ahmed Household/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Ahmed Khan/ })).toBeInTheDocument();
    expect(searchCustomers).toHaveBeenCalledWith("", expect.objectContaining({ page: 1, pageSize: 8 }));
  });

  it("searches by phone number on the server and shows the name and number", async () => {
    const user = userEvent.setup();
    const { searchCustomers, onChange } = setup();
    await user.type(field(), "1234567");
    const hit = await screen.findByRole("option", { name: /Ahmed Household/ });
    expect(hit).toHaveTextContent("+923001234567");
    await waitFor(() => expect(searchCustomers).toHaveBeenCalledWith("1234567", expect.objectContaining({ page: 1 })));
    await user.click(hit);
    expect(onChange).toHaveBeenCalledWith(AHMED);
  });

  it("pages through a long list instead of loading everyone", async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 8 }, (_, i) => person(`a${i}`, `Person ${i}`));
    const { searchCustomers } = setup({ pages: [many, [person("b1", "Zubair")]] });
    await user.click(field());
    await screen.findByRole("option", { name: /Person 0/ });
    await user.click(screen.getByRole("button", { name: "More" }));
    expect(await screen.findByRole("option", { name: /Zubair/ })).toBeInTheDocument();
    expect(searchCustomers).toHaveBeenLastCalledWith("", expect.objectContaining({ page: 2 }));
  });

  it("offers to add a new customer even when matches exist, using the typed name", async () => {
    const user = userEvent.setup();
    setup();
    await user.type(field(), "Ahmed");
    await screen.findByRole("option", { name: /Ahmed Household/ });
    // Matches AND the add action: a same name can still be a different person.
    await user.click(screen.getByRole("button", { name: /Add .Ahmed. as a new customer/ }));
    expect(screen.getByRole("heading", { name: "New customer" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Customer name/)).toHaveValue("Ahmed");
  });

  it("saves a customer with only a name, then selects it and says so", async () => {
    const user = userEvent.setup();
    const saved = person("new1", "Bilal");
    const createCustomer = vi.fn().mockResolvedValue(saved);
    const onChange = vi.fn();
    setup({ createCustomer, onChange, pages: [[]] });
    await user.type(field(), "Bilal");
    await user.click(await screen.findByRole("button", { name: /Add .Bilal. as a new customer/ }));
    await user.click(screen.getByRole("button", { name: "Save customer" }));

    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(1));
    expect(createCustomer).toHaveBeenCalledWith({ operation_id: "op-1", display_name: "Bilal", phones: [] });
    expect(onChange).toHaveBeenCalledWith(saved);
  });

  it("sends the phone and address when given, and rejects a short phone before saving", async () => {
    const user = userEvent.setup();
    const createCustomer = vi.fn().mockResolvedValue(person("new2", "Sara"));
    setup({ createCustomer, pages: [[]] });
    await user.click(field());
    await user.click(await screen.findByRole("button", { name: "Add new customer" }));
    await user.type(screen.getByLabelText(/Customer name/), "Sara");
    await user.type(screen.getByLabelText(/Phone number/), "12");
    await user.click(screen.getByRole("button", { name: "Save customer" }));
    expect(screen.getByText(/Enter a valid phone number/)).toBeInTheDocument();
    expect(createCustomer).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/Phone number/));
    await user.type(screen.getByLabelText(/Phone number/), "0300 1234567");
    await user.type(screen.getByLabelText(/Address/), "House 1");
    await user.click(screen.getByRole("button", { name: "Save customer" }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(1));
    expect(createCustomer).toHaveBeenCalledWith({
      operation_id: "op-1",
      display_name: "Sara",
      phones: ["0300 1234567"],
      address: { line1: "House 1" },
    });
  });

  it("shows possible matches before saving and never joins them together", async () => {
    const user = userEvent.setup();
    const createCustomer = vi.fn().mockResolvedValue(person("new3", "Ahmed Household"));
    setup({ createCustomer });
    await user.type(field(), "Ahmed");
    await screen.findByRole("option", { name: /Ahmed Household/ });
    await user.click(screen.getByRole("button", { name: /Add .Ahmed. as a new customer/ }));

    expect(screen.getByText("Already in the list. Is it one of these?")).toBeInTheDocument();
    expect(screen.getByText(/can still be a different person/)).toBeInTheDocument();
    // Saving anyway makes a separate record.
    await user.click(screen.getByRole("button", { name: "Save customer" }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(1));
  });

  it("a repeated Save keeps the same operation id, so it cannot make two customers", async () => {
    const user = userEvent.setup();
    let resolve: (c: CustomerDto) => void = () => {};
    const createCustomer = vi.fn(() => new Promise<CustomerDto>((r) => (resolve = r)));
    setup({ createCustomer: createCustomer as unknown as Api["createCustomer"], pages: [[]] });
    await user.click(field());
    await user.click(await screen.findByRole("button", { name: "Add new customer" }));
    await user.type(screen.getByLabelText(/Customer name/), "Zara");
    const button = screen.getByRole("button", { name: "Save customer" });
    await user.dblClick(button);
    expect(createCustomer).toHaveBeenCalledTimes(1);
    resolve(person("z1", "Zara"));
  });

  it("a failed save keeps what was typed and can be retried with the same id", async () => {
    const user = userEvent.setup();
    const createCustomer = vi
      .fn()
      .mockRejectedValueOnce(new OutcomeUnknownError())
      .mockResolvedValueOnce(person("h1", "Hina"));
    setup({ createCustomer, pages: [[]] });
    await user.click(field());
    await user.click(await screen.findByRole("button", { name: "Add new customer" }));
    await user.type(screen.getByLabelText(/Customer name/), "Hina");
    await user.type(screen.getByLabelText(/Phone number/), "0300 1234567");
    await user.click(screen.getByRole("button", { name: "Save customer" }));

    expect(await screen.findByText("Customer not saved.")).toBeInTheDocument();
    expect(screen.getByLabelText(/Customer name/)).toHaveValue("Hina");
    expect(screen.getByLabelText(/Phone number/)).toHaveValue("0300 1234567");

    await user.click(screen.getByRole("button", { name: "Save customer" }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalledTimes(2));
    expect(createCustomer.mock.calls[1]![0].operation_id).toBe("op-1"); // same attempt, not a new one
  });

  it("a refused save shows the server's reason in plain words", async () => {
    const user = userEvent.setup();
    const createCustomer = vi
      .fn()
      .mockRejectedValue(new ApiError({ status: 403, code: "FORBIDDEN", message: "No." }));
    setup({ createCustomer, pages: [[]] });
    await user.click(field());
    await user.click(await screen.findByRole("button", { name: "Add new customer" }));
    await user.type(screen.getByLabelText(/Customer name/), "Nope");
    await user.click(screen.getByRole("button", { name: "Save customer" }));
    expect(await screen.findByText("You are not allowed to do this. Ask the owner.")).toBeInTheDocument();
  });

  it("Cancel goes back to the search with nothing created", async () => {
    const user = userEvent.setup();
    const createCustomer = vi.fn();
    const onChange = vi.fn();
    setup({ createCustomer, onChange, pages: [[]] });
    await user.click(field());
    await user.click(await screen.findByRole("button", { name: "Add new customer" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(field()).toBeInTheDocument();
    expect(createCustomer).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("offers Continue as guest", async () => {
    const user = userEvent.setup();
    const { onGuest } = setup();
    await user.click(field());
    await user.click(await screen.findByRole("button", { name: "Continue as guest" }));
    expect(onGuest).toHaveBeenCalledTimes(1);
  });
});
