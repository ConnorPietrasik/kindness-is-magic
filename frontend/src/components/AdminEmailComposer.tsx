/**
 * AdminEmailComposer — right-docked, non-modal drawer for sending a freeform
 * ("custom") email to any recipient, with a live preview in the branded email
 * style.
 *
 * The drawer is intentionally non-modal on desktop: no backdrop, and the page
 * behind stays visible and interactive, so the admin can compose next to the
 * reference material (e.g. the family's wishes). The left edge is drag-to-
 * resize (double-click resets, arrow keys when focused); the chosen width is
 * remembered, and once the panel is at least TWO_COLUMN_MIN_WIDTH the form and
 * preview sit side by side — below that they stack. Dragging the edge past the
 * minimum (beyond a small grace, with a "Release to park" hint) — or the
 * header's park button — collapses the panel into a slim rail; pulling the
 * edge back, double-clicking, or an arrow key restores the previous width.
 * The form's state is kept while parked, so a draft is never lost. Below the
 * `lg` breakpoint the drawer is a full-width sheet with a light tap-to-close
 * backdrop.
 *
 * When the entry point passes `recipientOptions` (the people it knows about,
 * e.g. the family contact and the referrer), the recipient is a select over
 * them plus an "Other…" option that reveals a free-text field — the common
 * case is a click, not a typed email, which guards against typos to known
 * people. Entry points without options (e.g. the Emails page's "+ Compose")
 * get the plain editable field: anyone, anywhere. Entry points that draft
 * a personalized message (e.g. the thank-you page) pass
 * `prefilledSubject` / `prefilledMessage`, which land in the form on open
 * (the admin still edits before sending); `onSent` fires with the
 * recipient address after a successful send only, so the entry point can
 * react (e.g. mark the donor thanked). An optional Cc / Bcc section adds
 * envelope addresses — the server's unsubscribe gate covers To + Cc + Bcc,
 * and a blocked send's toast names the matching address(es). Sends via
 * POST /api/admin/emails/send, which reuses the shared send path:
 * the unsubscribe gate applies, and one SentEmail row (kind
 * custom_message) is recorded per attempt — including the subject, body,
 * and envelope — so the sent-email log is invalidated on every completed
 * attempt.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useEmailImageLibrary } from "../hooks/useEmailImageLibrary";
import { useMessageMarkerInsert } from "../hooks/useMessageMarkerInsert";
import { DEFAULT_PANEL_WIDTH, getMaxPanelWidth, MIN_PANEL_WIDTH, PARKED_PANEL_WIDTH, useResizablePanel } from "../hooks/useResizablePanel";
import { adminGetEmailSender, adminSendCustomEmail } from "../lib/api";
import {
  CUSTOM_EMAIL_DEFAULT_SUBJECT,
  canInsertImageMarker,
  MESSAGE_MAX_LENGTH,
  missingImageTokens,
  parseMessageBlocks,
} from "../lib/emailPreview";
import { adminEmailSender, adminSentEmails } from "../lib/queryKeys";
import { formatApiError } from "../lib/utils";
import { isValidEmail, parseManualEmails } from "../lib/validators";
import type { AdminSendEmailPayload } from "../types";
import { Button } from "./Button";
import { EmailImagePicker } from "./EmailImagePicker";
import { EmailPreviewFrame } from "./EmailPreviewFrame";
import { ErrorBox } from "./ErrorBox";
import { FormField } from "./FormField";
import { MessageBlocks } from "./MessageBlocks";

/** Select value for the "Other…" free-text recipient option. */
const OTHER = "other";

/** Narrowest panel width at which form and preview sit side by side (px). */
const TWO_COLUMN_MIN_WIDTH = 680;
// Mirrors Tailwind's `lg` — below it the drawer is a full-width sheet, so the
// px width and the two-column layout only apply at lg and up.
const LG_BREAKPOINT = 1024;
/** Popup roles that get Escape before the drawer does (each closes itself). */
const POPUP_ROLES_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"]';

/** A known recipient the entry point can offer in the recipient select. */
export interface EmailRecipientOption {
  /** The address sent to (the select option's value). */
  email: string;
  /** Short role shown before the address, e.g. "Family contact". */
  label: string;
}

export interface AdminEmailComposerProps {
  open: boolean;
  /** Context line under the title, e.g. "Family 2-1 — The Johnsons". Omit for a generic compose. */
  contextLabel?: string | null;
  /** Optional read-only reference block under the title (e.g. the family's wishes). */
  context?: ReactNode | null;
  /** Recipient preselected (a matching option) or pretyped (Other free text). */
  prefilledRecipient?: string | null;
  /** Subject prefilled when the dialog opens (the admin still edits before sending). */
  prefilledSubject?: string | null;
  /** Message body prefilled when the dialog opens (the admin still edits before sending). */
  prefilledMessage?: string | null;
  /** Known recipients offered as a select (plus "Other…" free text). Omit for a plain editable field. */
  recipientOptions?: EmailRecipientOption[] | null;
  /** Called with the recipient address after a SUCCESSFUL send only (skipped
      sends — unsubscribed, invalid address, SMTP failure — don't fire it). */
  onSent?: (recipientEmail: string) => void;
  onClose: () => void;
}

export function AdminEmailComposer({
  open,
  contextLabel = null,
  context = null,
  prefilledRecipient = null,
  prefilledSubject = null,
  prefilledMessage = null,
  recipientOptions = null,
  onSent,
  onClose,
}: AdminEmailComposerProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  // Recipient: one of the known options (its email) or "other" (free text)
  const [recipientChoice, setRecipientChoice] = useState(OTHER);
  const [otherRecipient, setOtherRecipient] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  // Cc/Bcc free text (parsed on send; blank → no envelope addresses)
  const [ccText, setCcText] = useState("");
  const [bccText, setBccText] = useState("");
  // The picture picker (a modal over this non-modal drawer)
  const [pickerOpen, setPickerOpen] = useState(false);
  const { textareaRef: messageRef, insertMarker } = useMessageMarkerInsert(message, setMessage);

  const {
    width,
    isResizing,
    collapsed,
    collapseArmed,
    onPointerDown: startResize,
    onDoubleClick: resetWidth,
    onKeyDown: resizeKeyDown,
    park,
    expand,
  } = useResizablePanel("kim:emailComposerWidth");

  // Track the lg breakpoint in JS too: the panel is CSS-full-width below it,
  // so the px width and the two-column layout only apply at lg and up.
  const [isLg, setIsLg] = useState(() => window.innerWidth >= LG_BREAKPOINT);
  useEffect(() => {
    const onWindowResize = () => setIsLg(window.innerWidth >= LG_BREAKPOINT);
    window.addEventListener("resize", onWindowResize);
    return () => window.removeEventListener("resize", onWindowResize);
  }, []);

  const panelRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<HTMLDivElement>(null);

  // Close on Escape (the drawer is non-modal, so there's no backdrop to
  // click) — but only when no popup is stacked on top of it. A confirm dialog
  // or open menu closes itself on Escape and gets the key first; the drawer
  // yields. Popups are detected by role, so any dialog/menu in the document
  // qualifies (the drawer's own panel is the one dialog we ignore).
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const popups = document.querySelectorAll<HTMLElement>(POPUP_ROLES_SELECTOR);
      if (Array.from(popups).some((el) => el !== panelRef.current)) return;
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  // Put focus in the drawer when it opens (when it closes, focus falls back
  // to the page, which is the point of a non-modal drawer).
  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  // When it parks, move focus to the resize handle — the element that can
  // restore the panel with an arrow key (the rail body is pointer-only).
  useEffect(() => {
    if (collapsed) handleRef.current?.focus();
  }, [collapsed]);

  const options = recipientOptions ?? [];
  const hasOptions = options.length > 0;
  const isOther = recipientChoice === OTHER;
  const recipient = isOther ? otherRecipient : recipientChoice;

  // The prefill, when it matches a known recipient — its email (a stable
  // string, so the reset effect below can depend on it directly) — else ""
  const prefillMatch = options.find((o) => o.email === prefilledRecipient)?.email ?? "";

  // Reset the form whenever the dialog opens — and when its prefill or option
  // match changes while open (e.g. the lazy referrer fetch landing). The
  // prefill lands in the select when it matches a known recipient, else in
  // the Other free-text field; subject/message prefill land in their inputs.
  useEffect(() => {
    if (open) {
      if (prefillMatch) setRecipientChoice(prefillMatch);
      else {
        setRecipientChoice(OTHER);
        setOtherRecipient(prefilledRecipient ?? "");
      }
      setSubject(prefilledSubject ?? "");
      setMessage(prefilledMessage ?? "");
      setCcText("");
      setBccText("");
    }
  }, [open, prefilledRecipient, prefillMatch, prefilledSubject, prefilledMessage]);

  const trimmedRecipient = recipient.trim();

  // Cc/Bcc parsed for the payload and the preview (blank → no addresses).
  const ccEmails = parseManualEmails(ccText);
  const bccEmails = parseManualEmails(bccText);

  // Obvious typos are flagged before submit — the server stays the authority
  // (it also enforces the length limit and the mail layer's stricter rules).
  const invalidCc = ccEmails.filter((email) => !isValidEmail(email));
  const invalidBcc = bccEmails.filter((email) => !isValidEmail(email));
  const hasCcBccError = invalidCc.length > 0 || invalidBcc.length > 0;

  // The library the message's picture markers resolve against — the picker
  // reads and updates the same entry, so an upload is immediately insertable
  // and a delete shows up as the message's own missing-image warning. While the
  // library is loading or failed it has no tokens to check against, so markers
  // aren't flagged (a genuinely bad one fails at send with the server's 422).
  const library = useEmailImageLibrary(open);
  const missingImages = library.isLoading || library.isError ? [] : missingImageTokens(message, library.tokens);

  const canSend = trimmedRecipient.length > 0 && message.trim().length > 0 && !hasCcBccError && missingImages.length === 0;

  // The configured From line for the preview (env-driven on the server,
  // changes only with a deploy — cache forever). The drawer is always
  // mounted by its page, so fetch only while it is open.
  const { data: sender } = useQuery({
    queryKey: adminEmailSender,
    queryFn: adminGetEmailSender,
    enabled: open,
    staleTime: Infinity,
  });

  const sendMut = useMutation({
    mutationFn: (data: AdminSendEmailPayload) => adminSendCustomEmail(data),
    onSuccess: (result) => {
      // A SentEmail row is recorded for every attempt (sent, unsubscribed,
      // invalid address, or SMTP failure) — always refresh the log.
      queryClient.invalidateQueries({ queryKey: adminSentEmails });
      if (result.sent) {
        toast.success("Email sent");
        // Only a real delivery counts (skipped sends above don't reach here).
        onSent?.(trimmedRecipient);
      } else if (result.reason === "unsubscribed") {
        // The response names exactly which To/Cc/Bcc address(es) matched.
        const blocked = result.unsubscribed_emails ?? [];
        toast.info(
          blocked.length > 0
            ? `Send skipped — ${blocked.join(", ")} ${blocked.length === 1 ? "has" : "have"} unsubscribed from our emails.`
            : "Send skipped — the recipient has unsubscribed from our emails."
        );
      } else if (result.reason === "invalid_address") {
        // The response names exactly which To/Cc/Bcc address(es) the mail
        // layer rejected — the To may be fine, so don't blame the recipient.
        const invalid = result.invalid_emails ?? [];
        const partLabels = { to: "Recipient", cc: "Cc", bcc: "Bcc" } as const;
        toast.error(
          invalid.length > 0
            ? `The email could not be sent — invalid ${invalid.length === 1 ? "address" : "addresses"}: ${invalid
                .map((entry) => `${partLabels[entry.part]} ${entry.address}`)
                .join(", ")}`
            : "The email could not be sent — the recipient address is invalid."
        );
      } else {
        toast.error("The email could not be sent (SMTP error). Please try again.");
      }
      onClose();
    },
    onError: (err: unknown) => {
      // Request-level failure (validation, rate limit, network) — stay open so
      // the admin can fix and retry.
      toast.error(formatApiError(err, "Failed to send email."));
    },
  });

  if (!open) return null;

  const blocks = parseMessageBlocks(message);
  const panelWidth = width ?? DEFAULT_PANEL_WIDTH;
  const twoCol = isLg && panelWidth >= TWO_COLUMN_MIN_WIDTH;
  const maxPanelWidth = getMaxPanelWidth();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    sendMut.mutate({
      recipient_email: trimmedRecipient,
      subject, // blank → null in the api function (server applies the default)
      message,
      cc_emails: ccEmails,
      bcc_emails: bccEmails,
    });
  }

  return (
    // Non-modal on desktop: the wrapper is pointer-transparent so the page
    // behind stays fully interactive; the drawer (and the mobile-only backdrop)
    // re-enable pointer events for themselves.
    <div className="pointer-events-none fixed inset-0 z-50">
      {/* Below lg the drawer is a full-width sheet: light backdrop, tap to close. */}
      <div className="pointer-events-auto absolute inset-0 bg-black/20 lg:hidden" onClick={onClose} role="presentation" />

      <div
        ref={panelRef}
        role="dialog"
        aria-label="Send email"
        tabIndex={-1}
        className="pointer-events-auto absolute inset-y-0 right-0 flex w-full flex-col bg-white shadow-2xl outline-none"
        style={isLg ? { width: collapsed ? PARKED_PANEL_WIDTH : panelWidth, maxWidth: "100%" } : undefined}
      >
        {/* Left-edge resize handle (lg+ only — the sheet is full-width below):
            drag to resize, drag past the minimum and release to park,
            double-click to reset/restore, arrow keys when focused. */}
        <div
          ref={handleRef}
          role="slider"
          aria-label="Resize panel"
          aria-orientation="horizontal"
          aria-valuemin={MIN_PANEL_WIDTH}
          aria-valuemax={maxPanelWidth}
          aria-valuenow={panelWidth}
          tabIndex={0}
          onPointerDown={startResize}
          onDoubleClick={resetWidth}
          onKeyDown={resizeKeyDown}
          className="group absolute inset-y-0 -left-2 z-10 hidden w-4 cursor-col-resize touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 lg:block"
        >
          <div
            className={
              "absolute inset-y-0 left-1/2 -translate-x-1/2 rounded-full transition-all " +
              (isResizing
                ? collapseArmed
                  ? "w-1 bg-violet-600"
                  : "w-0.5 bg-violet-400"
                : "w-0.5 bg-gray-200 group-hover:bg-violet-300 group-focus-visible:bg-violet-400")
            }
          />
          {collapseArmed && (
            /* Release and the panel parks into the slim rail */
            <span
              role="status"
              className="absolute -left-14 top-1/2 -translate-y-1/2 rounded-full bg-violet-600 px-2 py-1.5 text-xs font-medium whitespace-nowrap text-white shadow-md [writing-mode:vertical-rl]"
            >
              Release to park
            </span>
          )}
        </div>

        {collapsed ? (
          /* Parked rail: click the rail, pull the edge, or double-click it to
             restore. The form's state is kept, so the draft survives. */
          /* Keyboard restore lives on the adjacent slider handle (arrow keys). */
          /* biome-ignore lint/a11y/useKeyWithClickEvents: restore is reachable on the focusable resize handle next to this rail */
          <div className="flex min-h-0 flex-1 cursor-pointer flex-col items-center gap-4 py-3" onClick={expand}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onClose();
              }}
              aria-label="Close"
              className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
            >
              ✕
            </button>
            <span className="text-sm font-medium text-gray-500 [writing-mode:vertical-rl]">Send email</span>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-6">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-gray-900">Send email</h3>
                {contextLabel && <p className="text-sm text-gray-500">{contextLabel}</p>}
              </div>
              <div className="flex items-center">
                {/* Park — a desktop concept, so hidden where the drawer is a sheet */}
                <button
                  type="button"
                  onClick={park}
                  aria-label="Park panel"
                  title="Park panel — drag its edge back, double-click it, or press an arrow key to restore"
                  className="hidden rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 lg:inline-flex"
                >
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                    <path d="M2.5 7h9" />
                  </svg>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
                >
                  ✕
                </button>
              </div>
            </div>

            {context != null && (
              <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-700">{context}</div>
            )}

            <form onSubmit={handleSubmit} className={twoCol ? "grid grid-cols-2 gap-6" : "grid grid-cols-1 gap-6"}>
              <div className="flex flex-col gap-3">
                {hasOptions ? (
                  <>
                    <FormField
                      label="Recipient"
                      as="select"
                      fieldProps={{
                        value: recipientChoice,
                        onChange: (e: React.ChangeEvent<HTMLSelectElement>) => setRecipientChoice(e.target.value),
                        autoComplete: "off",
                      }}
                    >
                      {options.map((o) => (
                        <option key={o.email} value={o.email}>
                          {o.label} — {o.email}
                        </option>
                      ))}
                      <option value={OTHER}>Other…</option>
                    </FormField>
                    {isOther && (
                      <FormField
                        label="Recipient email"
                        type="email"
                        fieldProps={{
                          value: otherRecipient,
                          onChange: (e: React.ChangeEvent<HTMLInputElement>) => setOtherRecipient(e.target.value),
                          required: true,
                          placeholder: "recipient@example.com",
                          autoComplete: "email",
                        }}
                      />
                    )}
                  </>
                ) : (
                  <FormField
                    label="Recipient"
                    type="email"
                    fieldProps={{
                      value: recipient,
                      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setOtherRecipient(e.target.value),
                      required: true,
                      placeholder: "recipient@example.com",
                      autoComplete: "email",
                    }}
                  />
                )}
                <FormField
                  label="Subject (optional)"
                  fieldProps={{
                    value: subject,
                    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSubject(e.target.value),
                    placeholder: CUSTOM_EMAIL_DEFAULT_SUBJECT,
                    autoComplete: "off",
                    // Keep in sync with subject max_length on AdminSendEmailRequest (backend/app/schemas.py)
                    maxLength: 200,
                  }}
                />
                <FormField
                  label="Message"
                  as="textarea"
                  fieldProps={{
                    ref: messageRef,
                    value: message,
                    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setMessage(e.target.value),
                    required: true,
                    placeholder: "Write your message (plain text)…",
                    autoComplete: "off",
                    rows: 8,
                    maxLength: MESSAGE_MAX_LENGTH,
                  }}
                />
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setPickerOpen(true)}
                    disabled={!canInsertImageMarker(message)}
                    className="text-sm font-medium text-violet-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                    title="Insert a picture of, say, the dropoff location"
                  >
                    + Insert image
                  </button>
                  <span className="text-xs text-gray-400">
                    {message.length}/{MESSAGE_MAX_LENGTH}
                  </span>
                </div>
                {missingImages.length > 0 && (
                  <ErrorBox message="This message refers to an image that is no longer in the library — insert a new one or delete that line." />
                )}

                {/* Optional envelope addresses — collapsed so the To/subject/
                    message form stays compact. */}
                <details
                  className="rounded-lg border border-gray-200 bg-gray-50"
                  onToggle={(e) => {
                    // An invalid address blocks Send — keep the reason
                    // visible: the section can't stay collapsed while an
                    // error is active (it starts collapsed).
                    if (hasCcBccError && !e.currentTarget.open) e.currentTarget.open = true;
                  }}
                >
                  <summary className="cursor-pointer list-none px-3 py-2 text-sm font-medium text-gray-700">Cc / Bcc</summary>
                  <div className="flex flex-col gap-3 px-3 pb-3">
                    <FormField
                      label="Cc"
                      labelSuffix="(optional)"
                      as="textarea"
                      fieldProps={{
                        value: ccText,
                        onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setCcText(e.target.value),
                        placeholder: "One address per line, or comma-separated…",
                        rows: 2,
                        autoComplete: "off",
                      }}
                    />
                    {invalidCc.length > 0 && (
                      <ErrorBox message={`Invalid email address${invalidCc.length > 1 ? "es" : ""}: ${invalidCc.join(", ")}`} />
                    )}
                    <FormField
                      label="Bcc"
                      labelSuffix="(optional)"
                      as="textarea"
                      fieldProps={{
                        value: bccText,
                        onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setBccText(e.target.value),
                        placeholder: "One address per line, or comma-separated…",
                        rows: 2,
                        autoComplete: "off",
                      }}
                    />
                    {invalidBcc.length > 0 && (
                      <ErrorBox message={`Invalid email address${invalidBcc.length > 1 ? "es" : ""}: ${invalidBcc.join(", ")}`} />
                    )}
                  </div>
                </details>

                <div className="mt-1 flex justify-end gap-3">
                  <Button type="button" variant="secondary" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button type="submit" loading={sendMut.isPending} disabled={!canSend}>
                    {sendMut.isPending ? "Sending…" : "Send"}
                  </Button>
                </div>
              </div>

              {/* Live preview — same rendering rule as the server's (line
                  breaks and picture markers alike), with the configured From
                  line and the Cc/Bcc envelope */}
              <EmailPreviewFrame
                to={trimmedRecipient || null}
                from={sender ?? null}
                cc={ccEmails.length > 0 ? ccEmails : null}
                bcc={bccEmails.length > 0 ? bccEmails : null}
                subject={subject.trim() || CUSTOM_EMAIL_DEFAULT_SUBJECT}
              >
                {blocks.length > 0 ? (
                  <MessageBlocks blocks={blocks} altFor={library.labelFor} />
                ) : (
                  <p className="italic text-gray-400">Your message will appear here as you type.</p>
                )}
              </EmailPreviewFrame>
            </form>
          </div>
        )}
      </div>

      <EmailImagePicker open={pickerOpen} onClose={() => setPickerOpen(false)} onInsert={insertMarker} />
    </div>
  );
}
