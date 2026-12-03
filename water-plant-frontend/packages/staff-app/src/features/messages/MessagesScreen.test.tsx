import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Api, NotificationDto } from "@wp/api-client";
import { StaffServicesProvider } from "../../services";
import { MessagesScreen } from "./MessagesScreen";

const row = (over: Partial<NotificationDto>): NotificationDto => ({
  id: "n1",
  customer: "c1",
  customer_name: "Ahmed Household",
  recipient: "+923001234567",
  purpose: "PAYMENT_RECEIVED",
  channel: "WHATSAPP",
  language: "en",
  state: "DELIVERED",
  state_reason: "",
  created_at: "2026-11-17T10:00:00Z",
  updated_at: "2026-11-17T10:00:00Z",
  ...over,
});

function setup(rows: NotificationDto[], canRetry: boolean, retry = vi.fn()) {
  const api = {
    notifications: vi.fn().mockResolvedValue({ count: rows.length, next: null, previous: null, results: rows }),
    retryNotification: retry,
  } as unknown as Api;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <StaffServicesProvider services={{ api, newOperationId: () => "x" }}>
        <MessagesScreen canRetry={canRetry} />
      </StaffServicesProvider>
    </QueryClientProvider>,
  );
  return { retry };
}

describe("MessagesScreen", () => {
  it("shows the channel and whether it was sent", async () => {
    setup([row({}), row({ id: "n2", channel: "SMS", state: "FAILED" })], false);
    expect(await screen.findByText("By WhatsApp")).toBeInTheDocument();
    expect(screen.getByText("By SMS")).toBeInTheDocument();
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    // No retry permission: tell the user who can help instead of a button.
    expect(screen.queryByRole("button", { name: /send again/i })).not.toBeInTheDocument();
    expect(screen.getByText("Ask the owner to send it again.")).toBeInTheDocument();
  });

  it("sends a failed message again on the same channel and says so", async () => {
    const user = userEvent.setup();
    const retry = vi.fn().mockResolvedValue(row({ id: "n2", channel: "SMS", state: "PENDING" }));
    setup([row({ id: "n2", channel: "SMS", state: "FAILED" })], true, retry);
    await user.click(await screen.findByRole("button", { name: "Send again by SMS" }));
    expect(retry).toHaveBeenCalledWith("n2");
    expect(await screen.findByText("Sending again by SMS.")).toBeInTheDocument();
  });

  it("asks before sending an UNKNOWN message again", async () => {
    const user = userEvent.setup();
    const retry = vi.fn().mockResolvedValue(row({ state: "PENDING" }));
    setup([row({ state: "UNKNOWN" })], true, retry);
    await user.click(await screen.findByRole("button", { name: "Send again by WhatsApp" }));
    expect(retry).not.toHaveBeenCalled();
    expect(screen.getByText(/may get it twice/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, send again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("empty list says what the screen is for", async () => {
    setup([], true);
    expect(await screen.findByText("No messages yet.")).toBeInTheDocument();
  });
});
