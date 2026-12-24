import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastContainer } from "../context/ToastContext";
import { MIN_PANEL_WIDTH, PARKED_PANEL_WIDTH } from "../hooks/useResizablePanel";
import * as api from "../lib/api";
import { AdminEmailComposer } from "./AdminEmailComposer";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function wrap(
  props: Partial<React.ComponentProps<typeof AdminEmailComposer>> = {},
  images: Awaited<ReturnType<typeof api.adminListEmailImages>>["images"] = []
) {
  const onClose = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  // The preview's From line (the sender query resolves in every open render)
  vi.spyOn(api, "adminGetEmailSender").mockResolvedValue({
    from_name: "Kindness Is Magic",
    from_email: "no-reply@example.com",
  });
  // The picture library the message's markers are checked against — an empty
  // library by default (the marker check stays quiet); the picture tests pass
  // their own images.
  vi.spyOn(api, "adminListEmailImages").mockResolvedValue({ images });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ToastContainer>
        <AdminEmailComposer open onClose={onClose} {...props} />
      </ToastContainer>
    </QueryClientProvider>
  );
  return { onClose, ...utils };
}

async function fillAndSend(
  user: ReturnType<typeof userEvent.setup>,
  values: { recipient?: string; subject?: string; message?: string } = {}
) {
  const { recipient = "rec@example.com", subject = "Hi there", message = "Body text" } = values;
  await user.type(screen.getByLabelText("Recipient"), recipient);
  if (subject) await user.type(screen.getByLabelText("Subject (optional)"), subject);
  await user.type(screen.getByLabelText("Message"), message);
  await user.click(screen.getByRole("button", { name: "Send" }));
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe("AdminEmailComposer", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("renders nothing when closed", () => {
    wrap({ open: false });
    expect(screen.queryByText("Send email")).not.toBeInTheDocument();
  });

  it("prefills the recipient and shows the context label when provided", () => {
    wrap({ prefilledRecipient: "prefilled@example.com", contextLabel: "Family 2-1 — The Johnsons" });

    expect(screen.getByLabelText("Recipient")).toHaveValue("prefilled@example.com");
    expect(screen.getByText("Family 2-1 — The Johnsons")).toBeInTheDocument();
  });

  it("leaves the recipient blank without a prefill", () => {
    wrap();
    expect(screen.getByLabelText("Recipient")).toHaveValue("");
  });

  it("submits the trimmed recipient, subject, and message", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });

    wrap();

    await fillAndSend(user, {
      recipient: "  Rec@Example.COM ",
      subject: "  Hi there  ",
      message: "Line one\n\nLine two",
    });

    // Recipient is trimmed client-side; case/lowercasing happens server-side
    await waitFor(() => {
      expect(api.adminSendCustomEmail).toHaveBeenCalledWith({
        recipient_email: "Rec@Example.COM",
        subject: "  Hi there  ",
        message: "Line one\n\nLine two",
        cc_emails: [],
        bcc_emails: [],
      });
    });
  });

  it("sends a blank subject as-is (the api function converts it to null)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });

    wrap();

    await fillAndSend(user, { subject: "" });

    await waitFor(() => {
      expect(api.adminSendCustomEmail).toHaveBeenCalledWith({
        recipient_email: "rec@example.com",
        subject: "",
        message: "Body text",
        cc_emails: [],
        bcc_emails: [],
      });
    });
  });

  it("success: shows a success toast and closes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });
    const { onClose } = wrap();

    await fillAndSend(user);

    await waitFor(() => {
      expect(screen.getByText("Email sent")).toBeInTheDocument();
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("unsubscribed result: info toast naming the matching address, and closes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({
      sent: false,
      reason: "unsubscribed",
      unsubscribed_emails: ["gone@example.com"],
      invalid_emails: [],
    });
    const { onClose } = wrap();

    await fillAndSend(user);

    await waitFor(() => {
      expect(screen.getByText(/Send skipped — gone@example.com has unsubscribed/)).toBeInTheDocument();
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("unsubscribed result with several addresses: all are named (plural)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({
      sent: false,
      reason: "unsubscribed",
      unsubscribed_emails: ["one@example.com", "two@example.com"],
      invalid_emails: [],
    });
    wrap();

    await fillAndSend(user);

    await waitFor(() => {
      expect(screen.getByText(/Send skipped — one@example.com, two@example.com have unsubscribed/)).toBeInTheDocument();
    });
  });

  it("unsubscribed result without an address list: falls back to the generic toast", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({
      sent: false,
      reason: "unsubscribed",
      unsubscribed_emails: [],
      invalid_emails: [],
    });
    wrap();

    await fillAndSend(user);

    await waitFor(() => {
      expect(screen.getByText(/Send skipped — the recipient has unsubscribed/)).toBeInTheDocument();
    });
  });

  it("sends cc/bcc parsed from the optional fields (normalized, deduped)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });

    wrap();

    // Open the collapsed Cc/Bcc section and fill both fields
    await user.click(screen.getByText("Cc / Bcc"));
    await user.type(screen.getByLabelText("Cc (optional)"), "  CC@Example.com , cc@example.com\nb@x.com ");
    await user.type(screen.getByLabelText("Bcc (optional)"), "B1@X.COM");
    await fillAndSend(user);

    await waitFor(() => {
      expect(api.adminSendCustomEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          cc_emails: ["cc@example.com", "b@x.com"],
          bcc_emails: ["b1@x.com"],
        })
      );
    });
  });

  it("invalid cc/bcc entries: inline errors name them, Send is blocked, and the section can't stay collapsed", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });

    wrap();

    await user.click(screen.getByText("Cc / Bcc"));
    await user.type(screen.getByLabelText("Cc (optional)"), "nope");
    await user.type(screen.getByLabelText("Bcc (optional)"), "also-bad, fine@x.com");

    // Inline errors name exactly the offending entries (valid entries are not named)
    expect(await screen.findByText("Invalid email address: nope")).toBeInTheDocument();
    expect(screen.getByText("Invalid email address: also-bad")).toBeInTheDocument();

    // Send is blocked while an entry is invalid
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();

    // Closing the section while an error is active reopens it (the reason
    // must stay visible)
    const section = screen.getByText("Cc / Bcc").closest("details");
    await user.click(screen.getByText("Cc / Bcc"));
    expect(section).toHaveAttribute("open");

    // Fix the entries — the errors clear, Send unblocks, and the send goes
    // through with only the valid addresses
    await user.clear(screen.getByLabelText("Cc (optional)"));
    await user.type(screen.getByLabelText("Cc (optional)"), "ok@x.com");
    await user.clear(screen.getByLabelText("Bcc (optional)"));
    await user.type(screen.getByLabelText("Bcc (optional)"), "fine@x.com");
    await fillAndSend(user);

    await waitFor(() => {
      expect(api.adminSendCustomEmail).toHaveBeenCalledWith(
        expect.objectContaining({ cc_emails: ["ok@x.com"], bcc_emails: ["fine@x.com"] })
      );
    });
  });

  it("invalid_address result: error toast naming the failing Cc, and closes", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({
      sent: false,
      reason: "invalid_address",
      unsubscribed_emails: [],
      invalid_emails: [{ part: "cc", address: "bad@example.test" }],
    });
    const { onClose } = wrap();

    await fillAndSend(user);

    // The Cc is named — the recipient (To) is fine, so the toast must not
    // blame it
    await waitFor(() => {
      expect(screen.getByText(/The email could not be sent — invalid address: Cc bad@example\.test/)).toBeInTheDocument();
    });
    expect(onClose).toHaveBeenCalled();
  });

  it("invalid_address result for the recipient: names the Recipient part", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({
      sent: false,
      reason: "invalid_address",
      unsubscribed_emails: [],
      invalid_emails: [{ part: "to", address: "bad@example.test" }],
    });
    wrap();

    await fillAndSend(user);

    await waitFor(() => {
      expect(screen.getByText(/The email could not be sent — invalid address: Recipient bad@example\.test/)).toBeInTheDocument();
    });
  });

  it("invalid_address result with several addresses: all are named (plural)", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({
      sent: false,
      reason: "invalid_address",
      unsubscribed_emails: [],
      invalid_emails: [
        { part: "cc", address: "one@example.test" },
        { part: "bcc", address: "two@example.invalid" },
      ],
    });
    wrap();

    await fillAndSend(user);

    await waitFor(() => {
      expect(
        screen.getByText(/The email could not be sent — invalid addresses: Cc one@example\.test, Bcc two@example\.invalid/)
      ).toBeInTheDocument();
    });
  });

  it("invalid_address result without a list: falls back to the generic toast", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({
      sent: false,
      reason: "invalid_address",
      unsubscribed_emails: [],
      invalid_emails: [],
    });
    wrap();

    await fillAndSend(user);

    await waitFor(() => {
      expect(screen.getByText(/The email could not be sent — the recipient address is invalid/)).toBeInTheDocument();
    });
  });

  it("request failure: error toast from the API error, dialog stays open", async () => {
    const user = userEvent.setup();
    const apiError = Object.assign(new Error("Unprocessable Entity"), {
      response: { status: 422, data: { detail: "message must not be blank" } },
    });
    vi.spyOn(api, "adminSendCustomEmail").mockRejectedValue(apiError);
    const { onClose } = wrap();

    await fillAndSend(user);

    await waitFor(() => {
      expect(screen.getByText("message must not be blank")).toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
    // Still open — the admin can fix and retry
    expect(screen.getByLabelText("Recipient")).toBeInTheDocument();
  });

  it("disables Send until both recipient and message are present", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });
    wrap();

    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();

    await user.type(screen.getByLabelText("Recipient"), "rec@example.com");
    expect(send).toBeDisabled();

    await user.type(screen.getByLabelText("Message"), "Body text");
    expect(send).toBeEnabled();
  });

  it("live preview shows the From, recipient meta lines, Cc/Bcc lines, and message paragraphs", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });
    wrap();

    await user.type(screen.getByLabelText("Recipient"), "rec@example.com");
    await user.click(screen.getByText("Cc / Bcc"));
    await user.type(screen.getByLabelText("Cc (optional)"), "cc@example.com");
    await user.type(screen.getByLabelText("Message"), "First paragraph\n\nSecond paragraph");

    // Configured sender in the From line (env-driven, read from the server)
    expect(screen.getByText("From: Kindness Is Magic <no-reply@example.com>")).toBeInTheDocument();
    expect(screen.getByText("To: rec@example.com — Subject: A message from Kindness Is Magic ✨")).toBeInTheDocument();
    expect(screen.getByText("Cc: cc@example.com")).toBeInTheDocument();
    expect(screen.queryByText("Bcc:")).not.toBeInTheDocument();
    expect(screen.getByText("First paragraph")).toBeInTheDocument();
    expect(screen.getByText("Second paragraph")).toBeInTheDocument();
  });
});

describe("AdminEmailComposer drawer behavior", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
    localStorage.clear();
  });

  it("closes on Escape", async () => {
    const user = userEvent.setup();
    const { onClose } = wrap();

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes via the close button", async () => {
    const user = userEvent.setup();
    const { onClose } = wrap();

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("yields Escape to a popup stacked on top (e.g. a confirm dialog)", async () => {
    const user = userEvent.setup();
    const { onClose } = wrap();
    const popup = render(<div role="alertdialog">Delete person?</div>);

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    // Once the popup is gone, Escape closes the drawer again
    popup.unmount();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders a read-only context block under the title when provided", () => {
    wrap({ context: <p>Family wishes</p> });
    expect(screen.getByText("Family wishes")).toBeInTheDocument();
  });

  it("omits the context block when none is provided", () => {
    wrap();
    expect(screen.queryByText("Family wishes")).not.toBeInTheDocument();
  });

  // jsdom's default viewport is 1024px wide (at the lg breakpoint, so the
  // px width applies).
  function dragToWidth(px: number) {
    const handle = screen.getByRole("slider", { name: "Resize panel" });
    fireEvent.pointerDown(handle);
    fireEvent.pointerMove(window, { clientX: 1024 - px });
    fireEvent.pointerUp(window);
  }

  it("dragging the left edge resizes the drawer and persists the width", () => {
    wrap();
    const panel = screen.getByRole("dialog");
    // The default width is applied explicitly (single source of truth in the hook)
    expect(panel).toHaveStyle({ width: "520px" });

    dragToWidth(700);

    expect(panel).toHaveStyle({ width: "700px" });
    expect(localStorage.getItem("kim:emailComposerWidth")).toBe("700");
  });

  it("switches the form to two columns once the panel is wide enough", () => {
    wrap();
    const form = screen.getByRole("dialog").querySelector("form")!;
    expect(form).not.toHaveClass("grid-cols-2");

    dragToWidth(700);

    expect(form).toHaveClass("grid-cols-2");
  });

  it("double-clicking the handle resets to the default width", () => {
    wrap();
    const panel = screen.getByRole("dialog");

    dragToWidth(700);
    expect(panel).toHaveStyle({ width: "700px" });

    fireEvent.doubleClick(screen.getByRole("slider", { name: "Resize panel" }));

    expect(panel).toHaveStyle({ width: "520px" });
    expect(localStorage.getItem("kim:emailComposerWidth")).toBeNull();
  });

  it("arrow keys nudge the width when the handle is focused", () => {
    wrap();
    const panel = screen.getByRole("dialog");

    fireEvent.keyDown(screen.getByRole("slider", { name: "Resize panel" }), { key: "ArrowRight" });

    expect(panel).toHaveStyle({ width: `${520 + 16}px` });
  });

  /* ── Parking ──────────────────────────────────────────── */

  // Widen to 700 in its own drag, then park with a second gesture — so the
  // park keeps a non-default width to restore.
  function parkDrag() {
    const handle = screen.getByRole("slider", { name: "Resize panel" });
    fireEvent.pointerDown(handle);
    fireEvent.pointerMove(window, { clientX: 1024 - 700 });
    fireEvent.pointerUp(window, { clientX: 1024 - 700 });
    const armedX = 1024 - (MIN_PANEL_WIDTH - 24);
    fireEvent.pointerDown(handle);
    fireEvent.pointerMove(window, { clientX: armedX });
    fireEvent.pointerUp(window, { clientX: armedX });
  }

  it("hints while dragging past the min, then parks into the rail on release", () => {
    wrap();
    const panel = screen.getByRole("dialog");
    const handle = screen.getByRole("slider", { name: "Resize panel" });

    // Widen to 700 first, so the park gesture keeps a non-default width
    fireEvent.pointerDown(handle);
    fireEvent.pointerMove(window, { clientX: 1024 - 700 });
    fireEvent.pointerUp(window, { clientX: 1024 - 700 });

    fireEvent.pointerDown(handle);
    fireEvent.pointerMove(window, { clientX: 1024 - (MIN_PANEL_WIDTH - 8) }); // past the edge, inside the grace
    expect(screen.queryByText("Release to park")).not.toBeInTheDocument();

    fireEvent.pointerMove(window, { clientX: 1024 - (MIN_PANEL_WIDTH - 24) }); // armed
    expect(screen.getByText("Release to park")).toBeInTheDocument();
    expect(panel).toHaveStyle({ width: `${MIN_PANEL_WIDTH}px` }); // clamped while armed

    fireEvent.pointerUp(window, { clientX: 1024 - (MIN_PANEL_WIDTH - 24) });
    expect(panel).toHaveStyle({ width: `${PARKED_PANEL_WIDTH}px` });
    expect(screen.queryByText("Release to park")).not.toBeInTheDocument();
    // Focus moved to the handle so an arrow key restores immediately
    expect(handle).toHaveFocus();
    // The rail offers restore (its label) and close
    expect(screen.getByText("Send email")).toBeInTheDocument();
    // …and restoring brings back the pre-gesture width
    fireEvent.doubleClick(handle);
    expect(panel).toHaveStyle({ width: "700px" });
  });

  it("double-clicking the rail restores the pre-park width", () => {
    wrap();
    parkDrag();
    expect(screen.getByRole("dialog")).toHaveStyle({ width: `${PARKED_PANEL_WIDTH}px` });

    fireEvent.doubleClick(screen.getByRole("slider", { name: "Resize panel" }));
    expect(screen.getByRole("dialog")).toHaveStyle({ width: "700px" });
  });

  it("clicking the rail body restores the panel", async () => {
    const user = userEvent.setup();
    wrap();
    parkDrag();

    await user.click(screen.getByText("Send email"));
    expect(screen.getByRole("dialog")).toHaveStyle({ width: "700px" });
  });

  it("pulling the edge from the rail opens the panel following the pointer", () => {
    wrap();
    parkDrag();

    const handle = screen.getByRole("slider", { name: "Resize panel" });
    fireEvent.pointerDown(handle);
    fireEvent.pointerMove(window, { clientX: 1024 - 200 });
    fireEvent.pointerMove(window, { clientX: 1024 - 500 });
    fireEvent.pointerUp(window, { clientX: 1024 - 500 });

    expect(screen.getByRole("dialog")).toHaveStyle({ width: "500px" });
  });

  it("keeps the draft across park and restore", async () => {
    const user = userEvent.setup();
    wrap();

    await user.type(screen.getByLabelText("Message"), "Half finished");
    parkDrag();
    expect(screen.queryByLabelText("Message")).not.toBeInTheDocument();

    fireEvent.doubleClick(screen.getByRole("slider", { name: "Resize panel" }));
    expect(screen.getByLabelText("Message")).toHaveValue("Half finished");
  });

  it("parks via the header button and closes from the rail", async () => {
    const user = userEvent.setup();
    const { onClose } = wrap();

    await user.click(screen.getByRole("button", { name: "Park panel" }));
    expect(screen.getByRole("dialog")).toHaveStyle({ width: `${PARKED_PANEL_WIDTH}px` });
    // Focus moved to the handle so a keyboard user can restore with an arrow key
    expect(screen.getByRole("slider", { name: "Resize panel" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("arrow keys restore the panel when focused on the rail", () => {
    wrap();
    parkDrag();

    fireEvent.keyDown(screen.getByRole("slider", { name: "Resize panel" }), { key: "ArrowRight" });
    expect(screen.getByRole("dialog")).toHaveStyle({ width: "700px" });
  });
});

describe("AdminEmailComposer with recipient options", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  const options = [
    { email: "alice@example.com", label: "Family contact" },
    { email: "ray@example.com", label: "Referrer" },
  ];

  it("renders a recipient select with the prefill selected, no free-text field", () => {
    wrap({ prefilledRecipient: "ray@example.com", recipientOptions: options });

    expect(screen.getByLabelText("Recipient")).toHaveValue("ray@example.com");
    expect(screen.getByRole("option", { name: "Family contact — alice@example.com" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Referrer — ray@example.com" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Other…" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Recipient email")).not.toBeInTheDocument();
  });

  it("prefill that matches no option lands in the Other free-text field", () => {
    wrap({ prefilledRecipient: "stranger@example.com", recipientOptions: options });

    expect(screen.getByLabelText("Recipient")).toHaveValue("other");
    expect(screen.getByLabelText("Recipient email")).toHaveValue("stranger@example.com");
  });

  it("switching the select to another known recipient sends to it", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });
    wrap({ prefilledRecipient: "alice@example.com", recipientOptions: options });

    await user.selectOptions(screen.getByLabelText("Recipient"), "ray@example.com");
    await user.type(screen.getByLabelText("Message"), "Body text");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(api.adminSendCustomEmail).toHaveBeenCalledWith(expect.objectContaining({ recipient_email: "ray@example.com" }));
    });
  });

  it("selecting Other… reveals the free-text field and sends to it", async () => {
    const user = userEvent.setup();
    vi.spyOn(api, "adminSendCustomEmail").mockResolvedValue({ sent: true, reason: null, unsubscribed_emails: [], invalid_emails: [] });
    wrap({ prefilledRecipient: "alice@example.com", recipientOptions: options });

    await user.selectOptions(screen.getByLabelText("Recipient"), "other");
    await user.type(screen.getByLabelText("Recipient email"), "newperson@example.com");
    await user.type(screen.getByLabelText("Message"), "Body text");
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => {
      expect(api.adminSendCustomEmail).toHaveBeenCalledWith(expect.objectContaining({ recipient_email: "newperson@example.com" }));
    });
  });

  it("disables Send until the Other free-text field is filled", async () => {
    const user = userEvent.setup();
    wrap({ prefilledRecipient: "alice@example.com", recipientOptions: options });

    await user.selectOptions(screen.getByLabelText("Recipient"), "other");

    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();

    await user.type(screen.getByLabelText("Recipient email"), "newperson@example.com");
    expect(send).toBeDisabled();

    await user.type(screen.getByLabelText("Message"), "Body text");
    expect(send).toBeEnabled();
  });
});

describe("AdminEmailComposer — pictures", () => {
  const libraryImage = {
    id: 1,
    url_token: "tok_dropoff1",
    label: "Warehouse front",
    content_type: "image/png",
    size_bytes: 2048,
    created_at: "2026-12-01T12:00:00Z",
    created_by_name: "Admin",
    family_id: null,
    family_name: null,
    donor_consent: false,
    public_consent: false,
  };

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  function withLibrary(images: (typeof libraryImage)[] = [libraryImage]) {
    return wrap({}, images);
  }

  async function openComposer(user: ReturnType<typeof userEvent.setup>) {
    await user.type(screen.getByLabelText("Recipient"), "rec@example.com");
    await user.type(screen.getByLabelText("Message"), "Drop gifts here:");
  }

  it("inserts a library picture's marker into the message", async () => {
    const user = userEvent.setup();
    withLibrary();
    await openComposer(user);

    await user.click(screen.getByRole("button", { name: "+ Insert image" }));
    await user.click(await screen.findByAltText("Warehouse front"));

    expect(screen.getByLabelText("Message")).toHaveValue("Drop gifts here:\n{{image:tok_dropoff1}}");
  });

  it("previews an inserted picture in place of its marker", async () => {
    const user = userEvent.setup();
    withLibrary();
    await openComposer(user);

    await user.click(screen.getByRole("button", { name: "+ Insert image" }));
    await user.click(await screen.findByAltText("Warehouse front"));

    const image = document.querySelector("img[src='/api/email-images/tok_dropoff1']");
    expect(image).toBeInTheDocument();
    expect(image).toHaveAttribute("alt", "Warehouse front");
  });

  it("blocks Send while the message references an image the library doesn't have", async () => {
    const user = userEvent.setup();
    withLibrary();
    await openComposer(user);
    // Pasted rather than typed: the marker's braces aren't literal to the
    // typing helper.
    await user.clear(screen.getByLabelText("Message"));
    await user.paste("Drop gifts here:\n{{image:tok_gone99}}");

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("allows Send once a known picture is the only one referenced", async () => {
    const user = userEvent.setup();
    withLibrary();
    await openComposer(user);
    await user.click(screen.getByRole("button", { name: "+ Insert image" }));
    await user.click(await screen.findByAltText("Warehouse front"));

    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    expect(screen.queryByText(/no longer in the library/)).not.toBeInTheDocument();
  });
});
