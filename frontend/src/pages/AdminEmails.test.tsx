import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../context/AuthContext";
import { ToastContainer } from "../context/ToastContext";
import * as api from "../lib/api";
import { auth } from "../lib/queryKeys";
import { formatDateTime, KIND_LABELS } from "../lib/utils";
import { headerUser } from "../test/fixtures";
import type { EmailKind, SentEmailSummary } from "../types";
import AdminEmails from "./AdminEmails";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const emptyListResponse = { emails: [], total: 0, page: 1, page_size: 50, total_pages: 0 };
const emptyReceivedResponse = { emails: [], total: 0, page: 1, page_size: 50, total_pages: 0 };
const emptyCampaignsResponse = { campaigns: [] };
const emptyTemplatesResponse = { templates: [] };
const emptyUnsubscribesResponse = { preferences: [], total: 0, page: 1, page_size: 50, total_pages: 0 };

/** Reports the current query string, so tests can assert what the URL holds. */
function SearchProbe() {
  return <div data-testid="search-probe">{useLocation().search}</div>;
}

const wrap = (entry = "/admin/emails") => {
  // The composer/view/campaign previews read the configured From line —
  // mock the API boundary so no test fires a real (failing) request
  vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({ from_name: "Kindness Is Magic", from_email: "no-reply@example.com" });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(auth, headerUser);
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <QueryClientProvider client={queryClient}>
        <ToastContainer>
          <AuthProvider>
            <AdminEmails />
            <SearchProbe />
          </AuthProvider>
        </ToastContainer>
      </QueryClientProvider>
    </MemoryRouter>
  );
};

function makeEmail(overrides: Partial<SentEmailSummary>): SentEmailSummary {
  return {
    id: 1,
    recipient_email: "family@example.com",
    subject: null,
    kind: "family_invite",
    status: "sent",
    failure_reason: null,
    sent_at: "2025-06-01T12:00:00Z",
    sender_name: "Jane Smith",
    ...overrides,
  };
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("KIND_LABELS", () => {
  const ALL_KINDS: EmailKind[] = [
    "family_invite",
    "referrer_invite",
    "referrer_invite_reminder",
    "password_reset",
    "family_pending",
    "family_verified",
    "family_rejected",
    "referrer_approved",
    "referrer_rejected",
    "claim_confirmation",
    "admin_failure_notice",
    "payment_request",
    "payment_confirmed",
    "payment_expired",
    "large_cash_claim_notice",
    "claim_cancellation_notice",
    "custom_message",
    "campaign",
  ];

  it("has a display label for every email kind", () => {
    for (const kind of ALL_KINDS) {
      expect(KIND_LABELS[kind]).toBeTruthy();
    }
    // No stale/extra kinds in the map
    expect(Object.keys(KIND_LABELS).sort()).toEqual([...ALL_KINDS].sort());
  });
});

describe("AdminEmails", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("renders one row per email with recipient, kind, status, sender, and sent date", async () => {
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue({
      emails: [
        makeEmail({
          id: 1,
          recipient_email: "alice@example.com",
          subject: "Welcome, Alice!",
          kind: "family_invite",
          status: "sent",
          sender_name: "Jane Smith",
        }),
        makeEmail({
          id: 2,
          recipient_email: "bob@example.com",
          subject: null, // non-custom kind — no subject is recorded
          kind: "password_reset",
          status: "failed",
          failure_reason: "SMTP error: connection refused",
          sender_name: null,
        }),
        makeEmail({
          id: 3,
          recipient_email: "carol@example.com",
          subject: "Your sponsorship is confirmed",
          kind: "claim_confirmation",
          status: "reset",
          sender_name: "Donor User",
        }),
      ],
      total: 3,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });

    wrap();

    await waitFor(() => {
      expect(screen.getByText("alice@example.com")).toBeInTheDocument();
    });

    // Sent row
    const sentRow = screen.getByText("alice@example.com").closest("tr")!;
    expect(sentRow).toHaveTextContent("Family Invite");
    expect(sentRow).toHaveTextContent("Sent");
    expect(sentRow).toHaveTextContent("Jane Smith");
    expect(sentRow).toHaveTextContent(formatDateTime("2025-06-01T12:00:00Z"));

    // Failed row — status includes the failure reason; null sender renders
    // a dash
    const failedRow = screen.getByText("bob@example.com").closest("tr")!;
    expect(failedRow).toHaveTextContent("Password Reset");
    expect(failedRow).toHaveTextContent("Failed — SMTP error: connection refused");
    expect(failedRow).toHaveTextContent("—");

    // Reset row
    const resetRow = screen.getByText("carol@example.com").closest("tr")!;
    expect(resetRow).toHaveTextContent("Sponsorship Confirmation");
    expect(resetRow).toHaveTextContent("Reset (not counted)");
    expect(resetRow).toHaveTextContent("Donor User");

    // Subject is hidden by default — no header and no subject cells
    expect(screen.queryByRole("columnheader", { name: "Subject" })).not.toBeInTheDocument();
    expect(screen.queryByText("Welcome, Alice!")).not.toBeInTheDocument();
  });

  it("shows the saved subject in its column when the Subject column is enabled", async () => {
    // Subject is hidden by default — seed the column visibility (an admin
    // who turned it on via Table settings)
    localStorage.setItem(
      "kim:columns:adminSentEmails",
      JSON.stringify(["recipient_email", "subject", "kind", "status", "sender_name", "sent_at"])
    );
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue({
      emails: [
        makeEmail({ id: 1, recipient_email: "alice@example.com", subject: "Welcome, Alice!", kind: "custom_message", status: "sent" }),
        makeEmail({ id: 2, recipient_email: "bob@example.com", subject: null, kind: "password_reset", status: "sent" }),
      ],
      total: 2,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });

    wrap();

    await waitFor(() => {
      expect(screen.getByText("alice@example.com")).toBeInTheDocument();
    });

    expect(screen.getByRole("columnheader", { name: "Subject" })).toBeInTheDocument();
    // The saved subject is shown; a null subject (non-custom kind) is a dash
    const sentRow = screen.getByText("alice@example.com").closest("tr")!;
    expect(sentRow).toHaveTextContent("Welcome, Alice!");
    const otherRow = screen.getByText("bob@example.com").closest("tr")!;
    expect(otherRow).toHaveTextContent("—");
  });

  it("View opens the history dialog with the saved subject, body, and envelope", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue({
      emails: [
        makeEmail({
          id: 7,
          recipient_email: "alice@example.com",
          subject: "Welcome, Alice!",
          kind: "custom_message",
          status: "sent",
          sender_name: null,
        }),
      ],
      total: 1,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetSentEmail").mockResolvedValue({
      id: 7,
      recipient_email: "alice@example.com",
      subject: "Welcome, Alice!",
      body_html: "<p>Welcome!</p>\n<p>See you soon</p>",
      cc_emails: ["cc@example.com"],
      bcc_emails: [],
      include_unsubscribe_link: true,
      template_keys: [],
      kind: "custom_message",
      status: "sent",
      failure_reason: null,
      sender_name: null,
      sent_at: "2025-06-01T12:00:00Z",
    });

    wrap();

    await user.click(await screen.findByRole("button", { name: "View" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Email to alice@example.com");
    expect(dialog).toHaveTextContent("To: alice@example.com — Subject: Welcome, Alice!");
    expect(dialog).toHaveTextContent("From: Kindness Is Magic <no-reply@example.com>");
    expect(dialog).toHaveTextContent("Cc: cc@example.com");
    expect(dialog).toHaveTextContent("See you soon");
  });

  it("shows the empty state when no emails match", async () => {
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue(emptyListResponse);

    wrap();

    await waitFor(() => {
      expect(screen.getByText("No sent emails found.")).toBeInTheDocument();
    });
  });

  it("+ Compose opens the composer with no prefill", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue(emptyListResponse);

    wrap();

    await user.click(await screen.findByRole("button", { name: "+ Compose" }));

    // Dialog title + blank recipient (no prefill)
    expect(await screen.findByText("Send email")).toBeInTheDocument();
    expect(screen.getByLabelText("Recipient")).toHaveValue("");
  });

  it("passes search, kind, and status filters to the API", async () => {
    const user = userEvent.setup();
    // Auto-advance time so the 1s search debounce fires quickly without freezing waitFor
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      const listSpy = vi
        .spyOn(api, "adminListSentEmails")
        .mockResolvedValueOnce({ ...emptyListResponse })
        .mockResolvedValue(emptyListResponse);

      wrap();

      // Initial request (no filters)
      await waitFor(() => {
        expect(listSpy).toHaveBeenCalledTimes(1);
      });
      expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ search: undefined, kind: undefined, status: undefined }));

      // Kind + status filters refetch immediately and reset to page 1
      await user.selectOptions(screen.getByLabelText("Kind filter"), "family_invite");
      await user.selectOptions(screen.getByLabelText("Status filter"), "failed");
      await waitFor(() => {
        expect(listSpy).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "family_invite", status: "failed" }));
      });

      // Search is debounced, then sent along with the other filters
      await user.type(screen.getByLabelText("Recipient email"), "test");
      await waitFor(() => {
        expect(listSpy).toHaveBeenLastCalledWith(
          expect.objectContaining({ search: "test", kind: "family_invite", status: "failed", page: 1 })
        );
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the sent log by default and switches tabs via the ?tab= param", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue(emptyListResponse);
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(emptyReceivedResponse);
    vi.spyOn(api, "adminListEmailCampaigns").mockResolvedValue(emptyCampaignsResponse);
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(emptyTemplatesResponse);
    vi.spyOn(api, "adminListEmailUnsubscribes").mockResolvedValue(emptyUnsubscribesResponse);

    wrap();

    // Default tab is the sent log
    expect(await screen.findByText("No sent emails found.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Sent" })).toHaveAttribute("aria-selected", "true");

    // The active tab references the rendered tabpanel; inactive tabs carry no aria-controls
    expect(screen.getByRole("tab", { name: "Sent" })).toHaveAttribute("aria-controls", "email-tabpanel-sent");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("id", "email-tabpanel-sent");
    expect(screen.getByRole("tab", { name: "Campaigns" })).not.toHaveAttribute("aria-controls");

    // Tabs are exclusive: only the active tab's content is mounted
    await user.click(screen.getByRole("tab", { name: "Received" }));
    expect(await screen.findByText("No received emails found.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Received" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText("No sent emails found.")).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Campaigns" }));
    expect(await screen.findByText(/No email campaigns yet/)).toBeInTheDocument();
    expect(screen.queryByText("No sent emails found.")).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Campaigns" })).toHaveAttribute("aria-selected", "true");

    await user.click(screen.getByRole("tab", { name: "Templates" }));
    expect(await screen.findByText("No email templates to show.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Templates" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByText(/No email campaigns yet/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Unsubscribes" }));
    expect(await screen.findByText("No unsubscribed emails.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Unsubscribes" })).toHaveAttribute("aria-selected", "true");
  });

  it("deep-links straight to a tab from the ?tab= param", async () => {
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue(emptyListResponse);
    vi.spyOn(api, "adminListReceivedEmails").mockResolvedValue(emptyReceivedResponse);
    vi.spyOn(api, "adminListEmailUnsubscribes").mockResolvedValue(emptyUnsubscribesResponse);

    wrap("/admin/emails?tab=received");

    expect(await screen.findByText("No received emails found.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Received" })).toHaveAttribute("aria-selected", "true");
  });

  it("deep-links straight to the unsubscribes tab from the ?tab= param", async () => {
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue(emptyListResponse);
    vi.spyOn(api, "adminListEmailUnsubscribes").mockResolvedValue(emptyUnsubscribesResponse);

    wrap("/admin/emails?tab=unsubscribes");

    expect(await screen.findByText("No unsubscribed emails.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Unsubscribes" })).toHaveAttribute("aria-selected", "true");
  });

  it("deep-links straight to the templates tab from the ?tab= param", async () => {
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue(emptyListResponse);
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(emptyTemplatesResponse);

    wrap("/admin/emails?tab=templates");

    expect(await screen.findByText("No email templates to show.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Templates" })).toHaveAttribute("aria-selected", "true");
  });

  it("falls back to the sent log for an unknown ?tab= value", async () => {
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue(emptyListResponse);

    wrap("/admin/emails?tab=bogus");

    expect(await screen.findByText("No sent emails found.")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Sent" })).toHaveAttribute("aria-selected", "true");
  });

  it("a templated sent row links to its example, opened on the Templates tab", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue({
      emails: [makeEmail({ id: 9, recipient_email: "alice@example.com", subject: null, kind: "family_invite", sender_name: null })],
      total: 1,
      page: 1,
      page_size: 50,
      total_pages: 1,
    });
    vi.spyOn(api, "adminGetSentEmail").mockResolvedValue({
      id: 9,
      recipient_email: "alice@example.com",
      subject: null,
      body_html: null,
      cc_emails: [],
      bcc_emails: [],
      include_unsubscribe_link: true,
      template_keys: ["family-invite"],
      kind: "family_invite",
      status: "sent",
      failure_reason: null,
      sender_name: null,
      sent_at: "2025-06-01T12:00:00Z",
    });
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue({
      templates: [
        {
          key: "family-invite",
          label: "Family invite",
          kind: "family_invite",
          audience: "family",
          trigger: "A referrer invites a family to register.",
          subject: "You're invited to join Kindness Is Magic",
          include_unsubscribe_link: true,
          html: "<html><body><p>Family invite</p></body></html>",
          notes: null,
        },
      ],
    });

    wrap();

    await user.click(await screen.findByRole("button", { name: "View" }));
    await user.click(await screen.findByRole("link", { name: "See an example in Templates" }));

    // Lands on the Templates tab, deep-linked to that entry — open, not collapsed
    expect(await screen.findByRole("tab", { name: "Templates" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: /Family invite/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTitle("Family invite preview")).toBeInTheDocument();
    expect(screen.getByTestId("search-probe")).toHaveTextContent("?tab=templates&template=family-invite");
  });

  it("switching tabs drops the templates tab's focus param", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminListSentEmails").mockResolvedValue(emptyListResponse);
    vi.spyOn(api, "adminListEmailTemplates").mockResolvedValue(emptyTemplatesResponse);
    vi.spyOn(api, "adminListEmailUnsubscribes").mockResolvedValue(emptyUnsubscribesResponse);

    wrap("/admin/emails?tab=templates&template=family-invite");

    await screen.findByText("No email templates to show.");
    await user.click(screen.getByRole("tab", { name: "Unsubscribes" }));

    expect(await screen.findByText("No unsubscribed emails.")).toBeInTheDocument();
    expect(screen.getByTestId("search-probe")).toHaveTextContent("?tab=unsubscribes");
  });
});
