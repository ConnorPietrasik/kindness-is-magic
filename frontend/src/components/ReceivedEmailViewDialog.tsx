/**
 * ReceivedEmailViewDialog — the received-email inbox drill-in.
 *
 * Shows one mirrored email: sender, subject, date, and the plain-text body.
 * The body is rendered as text only — ``html_body`` is stored for fidelity
 * but never rendered (inbound markup is untrusted and the stack has no
 * sanitizer). Offers a reply action (opens the reply dialog stacked on top)
 * and an unread toggle mirroring the Zeffy Seen/Unseen pattern.
 *
 * The read/unread state lives on the detail fetch (the list row may be
 * stale — opening an unread row from the list fires the mark-read
 * mutation, whose invalidation refreshes this query). The fetches live in
 * the body component, mounted only while a row is open (the ClaimModal
 * pattern). Escape goes through useDialogEscape's shared stack, so the
 * reply dialog opened on top of this one closes first.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { adminClearReceivedEmailRead, adminGetReceivedEmail, adminMarkReceivedEmailRead } from "../lib/api";
import { adminReceivedEmail, adminReceivedEmails, adminReceivedUnreadSummary, adminSentEmails } from "../lib/queryKeys";
import { formatApiError, formatDateTime } from "../lib/utils";
import type { ReceivedEmailSummary } from "../types";
import { Button } from "./Button";
import { MutationErrors } from "./MutationErrors";
import { ReceivedEmailReplyDialog } from "./ReceivedEmailReplyDialog";
import { PageSpinner } from "./Spinner";

export interface ReceivedEmailViewDialogProps {
  /** The row to view (null = closed). */
  email: ReceivedEmailSummary | null;
  onClose: () => void;
}

export function ReceivedEmailViewDialog({ email, onClose }: ReceivedEmailViewDialogProps) {
  // A drag that starts inside the dialog and ends on the backdrop fires
  // click on the backdrop (common ancestor of press and release) — close
  // only when both the pointer-down and the pointer-up stayed on it.
  const backdropPressRef = useRef({ down: false, up: false });

  // Close on Escape — through the shared open-dialogs stack, so a dialog
  // opened on top of this one (the reply composer) closes first.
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
        aria-label={`Email from ${email.from_email}`}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-gray-900">Email from {email.from_email}</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <ReceivedEmailViewDialogBody email={email} />
      </div>
    </div>
  );
}

/**
 * The fetched part of the dialog — mounted only while a row is open, so the
 * queries need no `enabled` gating.
 */
function ReceivedEmailViewDialogBody({ email }: { email: ReceivedEmailSummary }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  // The reply composer stacked on top of this dialog (closed by default)
  const [replyOpen, setReplyOpen] = useState(false);

  const {
    data: detail,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: adminReceivedEmail(email.id),
    queryFn: () => adminGetReceivedEmail(email.id),
  });

  // Read-state mutations refresh the list, this detail, and the banner. A
  // reply also lands in the sent log, so that list refreshes too.
  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: adminReceivedEmails });
    queryClient.invalidateQueries({ queryKey: adminReceivedEmail(email.id) });
    queryClient.invalidateQueries({ queryKey: adminReceivedUnreadSummary });
    queryClient.invalidateQueries({ queryKey: adminSentEmails });
  };

  const toggleRead = useMutation({
    mutationFn: (markRead: boolean) => (markRead ? adminMarkReceivedEmailRead(email.id) : adminClearReceivedEmailRead(email.id)),
    onSuccess: () => {
      invalidateAll();
      toast.success("Inbox updated");
    },
  });

  if (isLoading) return <PageSpinner />;

  if (isError || !detail) {
    return (
      <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
        <p>{formatApiError(error, "Could not load this email.")}</p>
        <Button variant="secondary" className="mt-2" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  const unread = detail.read_at == null;

  return (
    <>
      <MutationErrors mutations={[toggleRead]} fallback="Could not update the read state." />

      {/* Summary lines — sender, recipient, date, reply state */}
      <div className="mb-4 space-y-1 text-sm">
        <p className="text-gray-700">
          <span className="font-medium">{detail.from_name ? `${detail.from_name} ` : ""}</span>
          &lt;{detail.from_email}&gt; → {detail.to_email}
        </p>
        <p className="text-xs text-gray-500">
          {formatDateTime(detail.received_at)}
          {detail.replied_at != null && <> · Replied {formatDateTime(detail.replied_at)}</>}
          {unread && <> · Unread</>}
        </p>
      </div>

      {/* Subject */}
      <p className="mb-3 text-sm font-semibold text-gray-900">{detail.subject ?? "(no subject)"}</p>

      {/* Body — plain text only; html_body is stored but never rendered */}
      <div className="mb-6 max-h-[45vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-800">
        {detail.text_body ?? <span className="italic text-gray-400">No plain-text body was saved for this email.</span>}
      </div>

      {/* Actions */}
      <div className="flex items-center justify-between">
        <Button onClick={() => setReplyOpen(true)}>Reply</Button>
        <Button variant="secondary" onClick={() => toggleRead.mutate(unread)}>
          {unread ? "Mark as read" : "Mark as unread"}
        </Button>
      </div>

      <ReceivedEmailReplyDialog email={detail} open={replyOpen} onClose={() => setReplyOpen(false)} />
    </>
  );
}
