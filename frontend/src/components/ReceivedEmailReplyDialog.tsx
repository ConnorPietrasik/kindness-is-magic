/**
 * ReceivedEmailReplyDialog — reply to one received email.
 *
 * A small modal stacked on the inbox view dialog: subject (prefilled with
 * what the server will send — "Re: <original>", or "Re: (no subject)" when
 * the original arrived without a Subject, capped to the 200-char schema
 * limit), a plain-text message, and a live preview of the branded
 * send — the same plain-text-to-escaped-HTML convention every admin send
 * follows (the preview uses the shared splitMessageParagraphs rule and the
 * configured From line; the unsubscribe footer is omitted because replies go
 * to external senders with include_unsubscribe_link=False). The recipient is
 * fixed to the original sender (the server replies to the mirrored address
 * and threads via In-Reply-To/References); there is no cc/bcc — a reply is a
 * reply.
 *
 * On success the composer closes (the view dialog stays open, refreshed:
 * list, detail, banner, and sent-log queries all invalidate, so the "Replied"
 * state shows immediately).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, Fragment, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { adminGetEmailSender, adminReplyToReceivedEmail } from "../lib/api";
import { splitMessageParagraphs } from "../lib/emailPreview";
import { adminEmailSender, adminReceivedEmail, adminReceivedEmails, adminReceivedUnreadSummary, adminSentEmails } from "../lib/queryKeys";
import type { ReceivedEmailDetail } from "../types";
import { Button } from "./Button";
import { EmailPreviewFrame } from "./EmailPreviewFrame";
import { FormField } from "./FormField";
import { MutationErrors } from "./MutationErrors";

/** SentEmail.subject and the reply schema both cap the subject at 200. */
const REPLY_SUBJECT_MAX = 200;

/**
 * The subject the server applies when the composer's subject is blank — the
 * original subject kept as-is when already threaded, else "Re: <original>",
 * else "Re: (no subject)" (mirrors reply_to_received_email on the server).
 * Generated subjects are capped to the schema limit so the prefill is always
 * sendable. Also the prefill for the subject field.
 */
function defaultReplySubject(original: string | null | undefined): string {
  if (!original) return "Re: (no subject)";
  const subject = /^\s*re(\[\d+\])?\s*:/i.test(original) ? original : `Re: ${original}`;
  return subject.slice(0, REPLY_SUBJECT_MAX);
}

export interface ReceivedEmailReplyDialogProps {
  /** The email being replied to (detail — its read state is irrelevant here). */
  email: ReceivedEmailDetail;
  open: boolean;
  onClose: () => void;
}

export function ReceivedEmailReplyDialog({ email, open, onClose }: ReceivedEmailReplyDialogProps) {
  const toast = useToast();

  // Stacked on the view dialog — the shared escape stack gives this dialog
  // the Escape key first, closing only the composer.
  useDialogEscape(open, onClose);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 px-4" role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Reply to ${email.from_email}`}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 shadow-2xl"
      >
        <ReceivedEmailReplyDialogBody email={email} onClose={onClose} onSent={() => toast.success("Reply sent")} />
      </div>
    </div>
  );
}

/** The form + send mutation, split out so the inputs keep their state across re-renders. */
function ReceivedEmailReplyDialogBody({ email, onClose, onSent }: { email: ReceivedEmailDetail; onClose: () => void; onSent: () => void }) {
  // Prefill the subject with exactly what the server will send (the field's
  // blank fallback, mirrored by defaultReplySubject) — for emails that arrived
  // without a Subject header that's "Re: (no subject)", not a blank. The admin
  // still edits before sending.
  const [subject, setSubject] = useState(() => defaultReplySubject(email.subject));
  const [message, setMessage] = useState("");

  const queryClient = useQueryClient();
  const toast = useToast();

  // The configured From line for the preview (env-driven on the server,
  // changes only with a deploy — cache forever; the composer is mounted only
  // while the dialog is open).
  const { data: sender } = useQuery({
    queryKey: adminEmailSender,
    queryFn: adminGetEmailSender,
    staleTime: Infinity,
  });

  // Live preview of the send: the message under the shared line-break rule,
  // and the subject the server will actually use (the field's value, or the
  // blank-subject fallback it applies).
  const paragraphs = splitMessageParagraphs(message);
  const previewSubject = subject.trim() || defaultReplySubject(email.subject);

  const replyMut = useMutation({
    mutationFn: () => adminReplyToReceivedEmail(email.id, { subject: subject.trim() || null, message: message.trim() }),
    onSuccess: (result) => {
      // A reply lands in the sent log and stamps the received row — refresh
      // the inbox list, this email's detail (the "Replied" chip), the
      // dashboard banner, and the sent log.
      queryClient.invalidateQueries({ queryKey: adminReceivedEmails });
      queryClient.invalidateQueries({ queryKey: adminReceivedEmail(email.id) });
      queryClient.invalidateQueries({ queryKey: adminReceivedUnreadSummary });
      queryClient.invalidateQueries({ queryKey: adminSentEmails });
      if (result.sent) {
        onSent();
        onClose();
      } else if (result.reason === "invalid_address") {
        // The mirrored sender address failed the mail layer's strict
        // validation (e.g. a special-use domain) — the send never went out.
        const invalid = result.invalid_emails ?? [];
        toast.error(
          invalid.length > 0
            ? `The reply could not be sent — invalid sender address: ${invalid.map((entry) => entry.address).join(", ")}`
            : "The reply could not be sent — the sender's address is invalid."
        );
      } else {
        toast.error("The reply could not be sent (SMTP error). Please try again.");
      }
      // Either way the dialog stays open on failure so the admin can adjust
      // and retry. Request-level errors (rate limit, network) toast via
      // MutationErrors below.
    },
  });

  const canSend = message.trim().length > 0;

  return (
    <>
      <MutationErrors mutations={[replyMut]} fallback="Could not send the reply." />

      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-base font-semibold text-gray-900">Reply to {email.from_email}</h3>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
          aria-label="Close"
        >
          ✕
        </button>
      </div>

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend && !replyMut.isPending) replyMut.mutate();
        }}
      >
        <FormField
          label="Subject"
          labelSuffix='(blank keeps "Re: …")'
          htmlFor="reply-subject"
          fieldProps={{
            type: "text",
            autoComplete: "off",
            maxLength: REPLY_SUBJECT_MAX,
            value: subject,
            onChange: (e: ChangeEvent<HTMLInputElement>) => setSubject(e.target.value),
          }}
        />

        <FormField
          label="Message"
          as="textarea"
          htmlFor="reply-message"
          fieldProps={{
            rows: 8,
            maxLength: 5000,
            required: true,
            autoComplete: "off",
            value: message,
            onChange: (e: ChangeEvent<HTMLTextAreaElement>) => setMessage(e.target.value),
          }}
        />

        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={replyMut.isPending} disabled={!canSend}>
            Send reply
          </Button>
        </div>
      </form>

      {/* Live preview — same line-break rule as the server's rendering, with
          the configured From line. No unsubscribe footer: the server sends
          replies without the link (external senders aren't app users). */}
      <EmailPreviewFrame to={email.from_email} from={sender ?? null} subject={previewSubject} showUnsubscribeFooter={false}>
        {paragraphs.length > 0 ? (
          paragraphs.map((lines, i) => (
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
          <p className="italic text-gray-400">Your message will appear here as you type.</p>
        )}
      </EmailPreviewFrame>
    </>
  );
}
