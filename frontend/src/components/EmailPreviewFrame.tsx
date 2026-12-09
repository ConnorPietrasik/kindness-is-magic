import type { ReactNode } from "react";
import type { SenderInfo } from "../types";

export interface EmailPreviewFrameProps {
  /**
   * Recipient for the optional meta line. The line is rendered only when `to`
   * is provided — never keyed on the subject alone (InviteEmailPreview always
   * has a subject but must render unchanged when its email is null).
   */
  to?: string | null;
  /**
   * The configured sender for the From meta line (the GET /sender payload).
   * Rendered only when provided — InviteEmailPreview passes `to`/`subject`
   * but no `from`, so it shows just the To line.
   */
  from?: SenderInfo | null;
  /** CC envelope addresses for the meta block (rendered only when provided non-empty). */
  cc?: string[] | null;
  /** BCC envelope addresses for the meta block (rendered only when provided non-empty). */
  bcc?: string[] | null;
  /** Subject shown next to the recipient in the meta line (ignored without `to`). */
  subject?: string | null;
  /**
   * Render the gray unsubscribe footer (default). Set false for previews of
   * sends that omit the link — e.g. replies to received email, which go to
   * external senders with ``include_unsubscribe_link=False``.
   */
  showUnsubscribeFooter?: boolean;
  /** Email body content (between the branded header and the unsubscribe footer). */
  children: ReactNode;
}

/**
 * EmailPreviewFrame — branded header + white content + gray unsubscribe
 * footer, mirroring app/mail.py::_wrap_email.
 *
 * Shared by InviteEmailPreview, AdminEmailComposer, AdminCampaignDialog,
 * ReceivedEmailReplyDialog, and the sent-email history view so all previews
 * show the same chrome as the actual emails. The meta block (From / To / Cc / Bcc lines) sits ABOVE the
 * frame — UI chrome, not part of the email — so it can't read as body
 * content. Each line renders only when its value is provided, so callers
 * that pass none render the frame unchanged.
 */
export function EmailPreviewFrame({
  to = null,
  from = null,
  cc = null,
  bcc = null,
  subject,
  showUnsubscribeFooter = true,
  children,
}: EmailPreviewFrameProps) {
  const ccList = cc ?? [];
  const bccList = bcc ?? [];
  const hasMeta = Boolean(from || to || ccList.length > 0 || bccList.length > 0);

  return (
    <div className="mt-4">
      {/* Envelope meta block — above the frame (outside the email chrome),
          so it reads as preview context, not as part of the email body.
          Each line is a single text node (no nested element containing a
          bare address) — the InviteEmailPreview test asserts an exact-text
          match, and a second node holding just the address would be a
          strict-mode violation. */}
      {hasMeta && (
        <div className="mb-2 space-y-0.5 text-xs text-gray-500">
          {from && <p>{`From: ${from.from_name} <${from.from_email}>`}</p>}
          {to && <p>{`To: ${to}${subject ? ` — Subject: ${subject}` : ""}`}</p>}
          {ccList.length > 0 && <p>{`Cc: ${ccList.join(", ")}`}</p>}
          {bccList.length > 0 && <p>{`Bcc: ${bccList.join(", ")}`}</p>}
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-gray-200">
        {/* Branded header (mirrors _wrap_email in app/mail.py) */}
        <div className="bg-brand-dark px-6 py-4 text-center">
          <h4 className="text-xl font-bold text-white">Kindness Is Magic</h4>
        </div>

        {/* Email body */}
        <div className="bg-white px-6 py-6 text-sm text-gray-800">{children}</div>

        {/* Gray unsubscribe footer (mirrors _wrap_email in app/mail.py) */}
        {showUnsubscribeFooter && (
          <div className="border-t border-gray-100 px-6 py-4 text-center text-xs text-gray-400">
            If you no longer wish to receive these emails, click here to unsubscribe.
          </div>
        )}
      </div>
    </div>
  );
}
