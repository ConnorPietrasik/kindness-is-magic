/**
 * SentEmailViewDialog — the sent-email history drill-in.
 *
 * Shows one log row as the recipient saw it: the saved subject, body, and
 * envelope inside the shared branded preview frame (same chrome as the
 * compose/campaign previews). The saved body is server-generated HTML —
 * every user-provided value escaped at render time — parsed back into
 * paragraphs and re-rendered as React nodes (the frontend never injects
 * raw HTML). Only custom messages save their body; the other kinds (and
 * custom rows logged before body recording began) have none and show a
 * note instead.
 *
 * Rendered by SentEmailsTab; the row's summary fields are already loaded
 * (the table), only the body/envelope detail is fetched on open. The fetches
 * live in the body component, mounted only while a row is open (the
 * ClaimModal pattern) — no placeholder query is needed for the closed state.
 * Escape goes through useDialogEscape's shared stack, so a dialog opened on
 * top of this one closes first.
 */

import { useQuery } from "@tanstack/react-query";
import { Fragment, useRef } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { adminGetEmailSender, adminGetSentEmail } from "../lib/api";
import { parseBodyHtml } from "../lib/emailPreview";
import { adminEmailSender, adminSentEmail } from "../lib/queryKeys";
import { formatApiError, formatDateTime, formatEmailStatus, KIND_LABELS } from "../lib/utils";
import type { SentEmailSummary } from "../types";
import { Button } from "./Button";
import { EmailPreviewFrame } from "./EmailPreviewFrame";
import { InlineSpinner } from "./Spinner";

export interface SentEmailViewDialogProps {
  /** The row to view (null = closed). */
  email: SentEmailSummary | null;
  onClose: () => void;
}

export function SentEmailViewDialog({ email, onClose }: SentEmailViewDialogProps) {
  // A drag that starts inside the dialog and ends on the backdrop fires
  // click on the backdrop (common ancestor of press and release) — close
  // only when both the pointer-down and the pointer-up stayed on it.
  const backdropPressRef = useRef({ down: false, up: false });

  // Close on Escape — through the shared open-dialogs stack, so a dialog
  // opened on top of this one (e.g. a ConfirmDialog) closes first.
  useDialogEscape(email !== null, onClose);

  if (!email) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4"
      role="presentation"
      onPointerDown={(e) => {
        backdropPressRef.current.down = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        backdropPressRef.current.up = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const press = backdropPressRef.current;
        backdropPressRef.current = { down: false, up: false };
        if (e.target === e.currentTarget && press.down && press.up) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Email to ${email.recipient_email}`}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-gray-900">Email to {email.recipient_email}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {/* Summary line — from the already-loaded row (no fetch needed) */}
        <p className="mb-2 text-xs text-gray-500">
          {KIND_LABELS[email.kind]} · {formatEmailStatus(email.status, email.failure_reason)} · {formatDateTime(email.sent_at)}
        </p>

        <SentEmailViewDialogBody email={email} />
      </div>
    </div>
  );
}

/**
 * The fetched part of the dialog (detail + From line) — mounted only while a
 * row is open, so the queries need no `enabled` gating and no placeholder
 * row for the closed state.
 */
function SentEmailViewDialogBody({ email }: { email: SentEmailSummary }) {
  const {
    data: detail,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: adminSentEmail(email.id),
    queryFn: () => adminGetSentEmail(email.id),
  });

  // The configured From line (env-driven on the server, cached forever).
  // A failure here only hides the From line — the body is the point, so it
  // is not an error state.
  const { data: sender } = useQuery({
    queryKey: adminEmailSender,
    queryFn: adminGetEmailSender,
    staleTime: Infinity,
  });

  if (isLoading) return <InlineSpinner />;

  if (isError || !detail) {
    // Without this branch a failed fetch would spin forever (sent-email rows
    // are never deleted, so a 404 can't happen — only a transient failure).
    return (
      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        <p>{formatApiError(error, "Could not load this email.")}</p>
        <Button variant="secondary" className="mt-2" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  return (
    <EmailPreviewFrame
      from={sender ?? null}
      to={detail.recipient_email}
      cc={detail.cc_emails.length > 0 ? detail.cc_emails : null}
      bcc={detail.bcc_emails.length > 0 ? detail.bcc_emails : null}
      subject={detail.subject ?? undefined}
      showUnsubscribeFooter={detail.include_unsubscribe_link}
    >
      {detail.body_html ? (
        // Re-rendered as React nodes — the frontend never injects raw HTML
        parseBodyHtml(detail.body_html).map((lines, i) => (
          <p key={i} className="mb-3">
            {lines.map((line, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {line}
              </Fragment>
            ))}
          </p>
        ))
      ) : (
        <p className="italic text-gray-400">No body saved — only custom messages keep their body.</p>
      )}
    </EmailPreviewFrame>
  );
}
