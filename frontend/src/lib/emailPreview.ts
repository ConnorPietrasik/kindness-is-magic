/**
 * Shared parts for the admin email previews.
 *
 * Used by the AdminEmailComposer and AdminCampaignDialog previews and
 * InviteEmailPreview so none can drift from the server's rendering.
 */

/**
 * COUPLING: mirrors CUSTOM_EMAIL_DEFAULT_SUBJECT in backend/app/mail.py —
 * the subject the server applies when the admin leaves it blank. Shared by
 * the compose drawer and the campaign dialog so both placeholders (and
 * previews) show the same default.
 */
export const CUSTOM_EMAIL_DEFAULT_SUBJECT = "A message from Kindness Is Magic ✨";

/**
 * Line-break rule for email previews.
 *
 * Mirrors app/mail.py::render_custom_message_html (which renders the
 * plain-text message to escaped HTML for the actual send): normalize
 * \r\n to \n, blank lines split paragraphs, single newlines within a
 * paragraph stay as line breaks.
 */
export function splitMessageParagraphs(message: string): string[][] {
  return message
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .filter((p) => p.trim().length > 0)
    .map((p) => p.split("\n"));
}

/**
 * Parse a saved email body (SentEmail.body_html) into paragraphs of text
 * lines, for the sent-email history view dialog.
 *
 * Only custom messages save their body, so the saved HTML is always the
 * server's custom-message rendering (app/mail.py::render_custom_message_html):
 * `<p>` paragraphs whose escaped text lines are joined with `<br/>`. It is
 * parsed with DOMParser — which never executes anything — and re-rendered
 * as React nodes: the frontend never injects raw HTML. Inline elements
 * (should not occur in custom bodies) flatten to their text, so the view
 * shows the email's words (not its emphasis).
 */
export function parseBodyHtml(bodyHtml: string): string[][] {
  const doc = new DOMParser().parseFromString(bodyHtml, "text/html");
  const paragraphs: string[][] = [];
  for (const p of Array.from(doc.body.querySelectorAll("p"))) {
    const lines: string[] = [];
    let current = "";
    for (const node of Array.from(p.childNodes)) {
      if (node instanceof HTMLBRElement) {
        lines.push(current);
        current = "";
      } else {
        // Text nodes and any inline element (<strong>, etc.) — flatten to text
        current += node.textContent ?? "";
      }
    }
    lines.push(current);
    paragraphs.push(lines);
  }
  return paragraphs;
}
