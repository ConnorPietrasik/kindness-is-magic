import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import type { ReceivedEmailDetail, ReceivedEmailListResponse, ReceivedEmailSummary } from "../types";
import { ReceivedEmailsTab } from "./ReceivedEmailsTab";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const emptyListResponse: ReceivedEmailListResponse = { emails: [], total: 0, page: 1, page_size: 50, total_pages: 0 };

const wrap = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <ReceivedEmailsTab />
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

function makeEmail(overrides: Partial<ReceivedEmailSummary>): ReceivedEmailSummary {
  return {
    id: 1,
    from_email: "connor@example.com",
    from_name: "Connor",
    subject: "Hello there",
    received_at: "2026-12-08T12:00:00Z",
    read_at: null,
    replied_at: null,
    ...overrides,
  };
}

function makeDetail(overrides: Partial<ReceivedEmailDetail>): ReceivedEmailDetail {
  return {
    ...makeEmail(overrides),
    to_email: "donotreply@kindnessismagic.love",
    text_body: "This is a test email",
    html_body: "<div>This is a test email</div>",
    replied_sent_email_id: null,
    ...overrides,
  };
}

const listWith = (...emails: ReceivedEmailSummary[]): ReceivedEmailListResponse => ({
  emails,
  total: emails.length,
  page: 1,
  page_size: 50,
  total_pages: 1,
});

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("ReceivedEmailsTab", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("renders one row per email, with an unread dot only on unread rows", async () => {
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(
      listWith(makeEmail({ id: 1, subject: "Unread one" }), makeEmail({ id: 2, subject: "Read one", read_at: "2026-12-08T13:00:00Z" }))
    );
    wrap();
    await waitFor(() => expect(screen.getByText("Unread one")).toBeInTheDocument());
    expect(screen.getByText("Read one")).toBeInTheDocument();
    expect(screen.getAllByRole("img", { name: "Unread" })).toHaveLength(1);
  });

  it("empty state renders the no-emails note", async () => {
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(emptyListResponse);
    wrap();
    await waitFor(() => expect(screen.getByText("No received emails found.")).toBeInTheDocument());
  });

  it("opening an unread row marks it read and opens the view dialog", async () => {
    const email = makeEmail({ id: 7, subject: "Inbox hello" });
    const listSpy = vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(listWith(email));
    const markSpy = vi.spyOn(api, "adminMarkReceivedEmailRead").mockResolvedValue({ id: 7, read_at: "2026-12-08T14:00:00Z" });
    vi.spyOn(api, "adminGetReceivedEmail").mockResolvedValue(makeDetail({ id: 7, subject: "Inbox hello" }));
    wrap();
    await waitFor(() => expect(screen.getByText("Inbox hello")).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "View" }));

    await waitFor(() => expect(markSpy.mock.calls[0]?.[0]).toBe(7));
    // The view dialog opened with the fetched body (plain text; the HTML
    // part is never rendered).
    const dialog = await screen.findByRole("dialog", { name: "Email from connor@example.com" });
    await waitFor(() => expect(within(dialog).getByText("This is a test email")).toBeInTheDocument());
    expect(listSpy).toHaveBeenCalled();
  });

  it("opening a read row does not fire the mark-read mutation", async () => {
    const email = makeEmail({ id: 8, read_at: "2026-12-08T13:00:00Z" });
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(listWith(email));
    const markSpy = vi.spyOn(api, "adminMarkReceivedEmailRead");
    vi.spyOn(api, "adminGetReceivedEmail").mockResolvedValue(makeDetail({ id: 8, read_at: "2026-12-08T13:00:00Z" }));
    wrap();
    await waitFor(() => expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "View" }));
    await screen.findByRole("dialog", { name: "Email from connor@example.com" });

    expect(markSpy).not.toHaveBeenCalled();
  });

  it("the read-state filter refetches with the unread param", async () => {
    const listSpy = vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(emptyListResponse);
    wrap();
    // Wait for the first load to settle before touching the toolbar.
    const filter = await screen.findByLabelText("Read state filter");
    await userEvent.selectOptions(filter, "unread");
    await waitFor(() => {
      const calls = listSpy.mock.calls;
      expect(calls[calls.length - 1]?.[0]).toMatchObject({ unread: true });
    });
  });

  it("replying from the view dialog sends to the original sender and closes", async () => {
    const email = makeEmail({ id: 9, subject: "Gift question" });
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(listWith(email));
    vi.spyOn(api, "adminGetReceivedEmail").mockResolvedValue(makeDetail({ id: 9, subject: "Gift question" }));
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });
    const replySpy = vi
      .spyOn(api, "adminReplyToReceivedEmail")
      .mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });
    wrap();
    await waitFor(() => expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "View" }));

    const dialog = await screen.findByRole("dialog", { name: "Email from connor@example.com" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Reply" }));

    const replyDialog = await screen.findByRole("dialog", { name: "Reply to connor@example.com" });
    // Subject prefilled from the original.
    expect(within(replyDialog).getByLabelText(/Subject/)).toHaveValue("Re: Gift question");
    await userEvent.type(within(replyDialog).getByLabelText("Message"), "Sure thing!");
    await userEvent.click(within(replyDialog).getByRole("button", { name: "Send reply" }));

    await waitFor(() => expect(replySpy).toHaveBeenCalledWith(9, { subject: "Re: Gift question", message: "Sure thing!" }));
    // The composer closes on success (the view dialog stays open).
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Reply to connor@example.com" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
  });

  it("the reply composer previews the branded send with the From line and no unsubscribe footer", async () => {
    const email = makeEmail({ id: 12, subject: "RE: Gift question" }); // already threaded
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(listWith(email));
    vi.spyOn(api, "adminGetReceivedEmail").mockResolvedValue(makeDetail({ id: 12, subject: "RE: Gift question" }));
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });
    wrap();
    await waitFor(() => expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "View" }));
    const dialog = await screen.findByRole("dialog", { name: "Email from connor@example.com" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Reply" }));

    const replyDialog = await screen.findByRole("dialog", { name: "Reply to connor@example.com" });
    // Empty message: placeholder + the envelope meta lines, with the threaded
    // subject kept as-is (no stacked "Re: ").
    expect(within(replyDialog).getByText("Your message will appear here as you type.")).toBeInTheDocument();
    expect(within(replyDialog).getByText("From: Kindness Is Magic <no-reply@example.com>")).toBeInTheDocument();
    expect(within(replyDialog).getByText(/To: connor@example.com — Subject: RE: Gift question/)).toBeInTheDocument();
    // Replies go out without the unsubscribe link — the preview omits its footer too.
    expect(within(replyDialog).queryByText(/unsubscribe/i)).not.toBeInTheDocument();

    // Typing lands in the preview; a blank line splits paragraphs.
    await userEvent.type(within(replyDialog).getByLabelText("Message"), "First line.{enter}{enter}Second line.");
    expect(within(replyDialog).getByText("First line.")).toBeInTheDocument();
    expect(within(replyDialog).getByText("Second line.")).toBeInTheDocument();

    // Clearing the subject previews the server's blank-subject fallback
    // (threaded original → kept unchanged, no "Re: " stacked).
    await userEvent.clear(within(replyDialog).getByLabelText(/Subject/));
    expect(within(replyDialog).getByText(/Subject: RE: Gift question/)).toBeInTheDocument();
  });

  it("subject-less emails prefill the subject with the server's Re: fallback", async () => {
    const email = makeEmail({ id: 13, subject: null });
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(listWith(email));
    vi.spyOn(api, "adminGetReceivedEmail").mockResolvedValue(makeDetail({ id: 13, subject: null }));
    wrap();
    await waitFor(() => expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "View" }));
    const dialog = await screen.findByRole("dialog", { name: "Email from connor@example.com" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Reply" }));

    const replyDialog = await screen.findByRole("dialog", { name: "Reply to connor@example.com" });
    // Not blank: the field shows exactly what the server would send — the
    // reply keeps "Re:" form even without an original subject (mirrors
    // reply_to_received_email's "Re: (no subject)" fallback).
    expect(within(replyDialog).getByLabelText(/Subject/)).toHaveValue("Re: (no subject)");
  });

  it("a failed reply surfaces an error toast and keeps the composer open", async () => {
    const email = makeEmail({ id: 11, subject: "Bounce me" });
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(listWith(email));
    vi.spyOn(api, "adminGetReceivedEmail").mockResolvedValue(makeDetail({ id: 11, subject: "Bounce me" }));
    vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });
    vi.spyOn(api, "adminReplyToReceivedEmail").mockResolvedValue({
      sent: false,
      reason: "smtp_error",
      unsubscribed_emails: [],
      invalid_emails: [],
    });
    wrap();
    await waitFor(() => expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "View" }));

    const dialog = await screen.findByRole("dialog", { name: "Email from connor@example.com" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Reply" }));

    const replyDialog = await screen.findByRole("dialog", { name: "Reply to connor@example.com" });
    await userEvent.type(within(replyDialog).getByLabelText("Message"), "Sure thing!");
    await userEvent.click(within(replyDialog).getByRole("button", { name: "Send reply" }));

    // The send didn't go out — the admin gets told, and can fix and retry.
    expect(await screen.findByText(/The reply could not be sent/)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Reply to connor@example.com" })).toBeInTheDocument();
  });

  it("marking a read email unread clears the acknowledgment", async () => {
    const email = makeEmail({ id: 10, read_at: "2026-12-08T13:00:00Z" });
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(listWith(email));
    vi.spyOn(api, "adminGetReceivedEmail").mockResolvedValue(makeDetail({ id: 10, read_at: "2026-12-08T13:00:00Z" }));
    const clearSpy = vi.spyOn(api, "adminClearReceivedEmailRead").mockResolvedValue({ id: 10, read_at: null });
    wrap();
    await waitFor(() => expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument());
    await userEvent.click(screen.getByRole("button", { name: "View" }));

    const dialog = await screen.findByRole("dialog", { name: "Email from connor@example.com" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Mark as unread" })).toBeInTheDocument());
    await userEvent.click(within(dialog).getByRole("button", { name: "Mark as unread" }));

    await waitFor(() => expect(clearSpy.mock.calls[0]?.[0]).toBe(10));
  });
});
