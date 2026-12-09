import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as api from "../lib/api";
import { formatDateTime } from "../lib/utils";
import type { SentEmailDetail, SentEmailSummary } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { SentEmailViewDialog } from "./SentEmailViewDialog";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const row: SentEmailSummary = {
  id: 7,
  recipient_email: "rec@example.com",
  subject: "Hi there",
  kind: "custom_message",
  status: "sent",
  failure_reason: null,
  sender_name: null,
  sent_at: "2025-06-01T12:00:00Z",
};

const detail: SentEmailDetail = {
  ...row,
  body_html: "<p>Line one<br/>Line two</p>\n<p>Second paragraph</p>",
  cc_emails: ["cc@example.com"],
  bcc_emails: ["bcc@example.com"],
  include_unsubscribe_link: true,
};

function wrap(props: Partial<React.ComponentProps<typeof SentEmailViewDialog>> = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <SentEmailViewDialog email={row} onClose={vi.fn()} {...props} />
    </QueryClientProvider>
  );
  return { ...utils, queryClient };
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("SentEmailViewDialog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("renders nothing when no row is open", () => {
    wrap({ email: null });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the summary line, the From/To/Cc/Bcc envelope, and the parsed body", async () => {
    vi.spyOn(api, "adminGetSentEmail").mockResolvedValue(detail);
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });

    wrap();

    // Summary line from the already-loaded row
    expect(screen.getByText(`Custom Message · Sent · ${formatDateTime(row.sent_at)}`)).toBeInTheDocument();
    // Wait for the detail fetch
    await screen.findByText("From: Kindness Is Magic <no-reply@example.com>");
    expect(screen.getByText("To: rec@example.com — Subject: Hi there")).toBeInTheDocument();
    expect(screen.getByText("Cc: cc@example.com")).toBeInTheDocument();
    expect(screen.getByText("Bcc: bcc@example.com")).toBeInTheDocument();
    // Body re-rendered as React nodes (escaped, paragraph + line breaks)
    // — the <p>'s direct text is "Line one" + <br/> + "Line two".
    const firstPara = screen.getByText("Line oneLine two");
    expect(firstPara.querySelector("br")).not.toBeNull();
    expect(screen.getByText("Second paragraph")).toBeInTheDocument();
  });

  it("shows a note instead of a body when none is saved (non-custom kinds, legacy rows)", async () => {
    vi.spyOn(api, "adminGetSentEmail").mockResolvedValue({ ...detail, subject: null, body_html: null, cc_emails: [], bcc_emails: [] });
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });

    wrap({ email: { ...row, subject: null } });

    expect(await screen.findByText("No body saved — only custom messages keep their body.")).toBeInTheDocument();
    // No subject → the To line carries no "— Subject:" part
    expect(await screen.findByText("To: rec@example.com")).toBeInTheDocument();
  });

  it("omits the unsubscribe footer for sends logged without one (replies, internal notices)", async () => {
    vi.spyOn(api, "adminGetSentEmail").mockResolvedValue({ ...detail, include_unsubscribe_link: false });
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });

    wrap();

    await screen.findByText("Second paragraph");
    expect(screen.queryByText(/unsubscribe/i)).not.toBeInTheDocument();
  });

  it("with a dialog stacked on top, Escape closes only the topmost", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const topCancel = vi.fn();
    vi.spyOn(api, "adminGetSentEmail").mockResolvedValue(detail);
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });

    wrap({ onClose });
    const top = render(<ConfirmDialog open title="Confirm?" onConfirm={vi.fn()} onCancel={topCancel} />);

    await screen.findByText("Second paragraph");
    await user.keyboard("{Escape}");
    // The topmost dialog closes; this one stays open
    expect(topCancel).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Simulate the parent closing the top dialog — Escape then reaches this one
    top.unmount();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when Escape is pressed", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    vi.spyOn(api, "adminGetSentEmail").mockResolvedValue(detail);
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });

    wrap({ onClose });

    await screen.findByText("Second paragraph");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("a failed detail fetch shows an error with a working retry (not an endless spinner)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminGetSentEmail").mockRejectedValueOnce(new Error("network down")).mockResolvedValueOnce(detail);
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });

    wrap({ onClose: vi.fn() });

    // The failure lands in the error state, with the message + retry
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText("Second paragraph")).not.toBeInTheDocument();

    // Retry refetches and renders the email
    await user.click(retry);
    await screen.findByText("Second paragraph");
  });
});
