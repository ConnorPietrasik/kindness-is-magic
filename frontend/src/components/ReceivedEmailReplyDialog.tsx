/**
 * ReceivedEmailReplyDialog — reply to one received email.
 *
 * A small modal stacked on the inbox view dialog: subject (prefilled with
 * what the server will send — "Re: <original>", or "Re: (no subject)" when
 * the original arrived without a Subject, capped to the 200-char schema
 * limit), a plain-text message, and a live preview of the branded
 * send — the same plain-text-to-escaped-HTML convention every admin send
 * follows (the preview shares the server's rendering rule, picture markers
 * included, and the configured From line; the unsubscribe footer is omitted
 * because replies go to external senders with include_unsubscribe_link=False).
 * The recipient is fixed to the original sender (the server replies to the mirrored address
 * and threads via In-Reply-To/References); there is no cc/bcc — a reply is a
 * reply.
 *
 * On success the composer closes (the view dialog stays open, refreshed:
 * list, detail, banner, and sent-log queries all invalidate, so the "Replied"
 * state shows immediately).
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { useEmailImageLibrary } from "../hooks/useEmailImageLibrary";
import { useMessageMarkerInsert } from "../hooks/useMessageMarkerInsert";
import { adminGetEmailSender, adminReplyToReceivedEmail } from "../lib/api";
import { canInsertImageMarker, MESSAGE_MAX_LENGTH, missingImageTokens, parseMessageBlocks } from "../lib/emailPreview";
import { adminEmailSender, adminReceivedEmail, adminReceivedEmails, adminReceivedUnreadSummary, adminSentEmails } from "../lib/queryKeys";
import type { ReceivedEmailDetail } from "../types";
import { Button } from "./Button";
import { EmailImagePicker } from "./EmailImagePicker";
import { EmailPreviewFrame } from "./EmailPreviewFrame";
import { ErrorBox } from "./ErrorBox";
import { FormField } from "./FormField";
import { MessageBlocks } from "./MessageBlocks";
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
  const [pickerOpen, setPickerOpen] = useState(false);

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

  // Live preview of the send: the message under the shared rendering rule
  // (line breaks and picture markers alike), and the subject the server will
  // actually use (the field's value, or the blank-subject fallback it applies).
  const blocks = parseMessageBlocks(message);
  const previewSubject = subject.trim() || defaultReplySubject(email.subject);

  // The library the message's picture markers resolve against — the picker
  // reads and updates the same query as every other composer. While the
  // library is loading or failed it has no tokens to check against, so markers
  // aren't flagged (a genuinely bad one fails at send with the server's 422).
  const library = useEmailImageLibrary();
  const missingImages = library.isLoading || library.isError ? [] : missingImageTokens(message, library.tokens);
  const { textareaRef: messageRef, insertMarker } = useMessageMarkerInsert(message, setMessage);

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

  const canSend = message.trim().length > 0 && missingImages.length === 0;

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

        <div>
          <FormField
            label="Message"
            as="textarea"
            htmlFor="reply-message"
            fieldProps={{
              ref: messageRef,
              rows: 8,
              maxLength: MESSAGE_MAX_LENGTH,
              required: true,
              autoComplete: "off",
              value: message,
              onChange: (e: ChangeEvent<HTMLTextAreaElement>) => setMessage(e.target.value),
            }}
          />
          <div className="mt-1 flex items-center justify-between">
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
            <ErrorBox
              className="mt-2"
              message="This message refers to an image that is no longer in the library — insert a new one or delete that line."
            />
          )}
        </div>

        <div className="flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={replyMut.isPending} disabled={!canSend}>
            Send reply
          </Button>
        </div>
      </form>

      {/* Live preview — the server's rendering rule, with the configured
          From line. No unsubscribe footer: the server sends replies without
          the link (external senders aren't app users). */}
      <EmailPreviewFrame to={email.from_email} from={sender ?? null} subject={previewSubject} showUnsubscribeFooter={false}>
        {blocks.length > 0 ? (
          <MessageBlocks blocks={blocks} altFor={library.labelFor} />
        ) : (
          <p className="italic text-gray-400">Your message will appear here as you type.</p>
        )}
      </EmailPreviewFrame>

      <EmailImagePicker open={pickerOpen} onClose={() => setPickerOpen(false)} onInsert={insertMarker} />
    </>
  );
}
