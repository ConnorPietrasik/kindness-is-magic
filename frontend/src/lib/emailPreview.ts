/**
 * Shared parts for the admin email previews.
 *
 * Used by the AdminEmailComposer, AdminCampaignDialog, the reply dialog, the
 * sent-email history view, and InviteEmailPreview so none can drift from the
 * server's rendering.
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

// ---------------------------------------------------------------------------
// Image markers (mirrors backend/app/email_images.py)
// ---------------------------------------------------------------------------

/** Path the library pictures are served from — also the tail of an email's img src. */
export const EMAIL_IMAGE_PATH = "/api/email-images/";

/** COUPLING: mirrors EMAIL_IMAGE_LABEL_MAX_LENGTH in backend/app/models.py. */
export const EMAIL_IMAGE_LABEL_MAX_LENGTH = 120;

/**
 * COUPLING: mirrors IMAGE_MARKER_RE in backend/app/email_images.py — the
 * whole-line marker a composed message uses to name a library picture. Only a
 * line that is nothing but the marker counts, so a marker typed inside a
 * sentence is plain text to both sides.
 */
export const IMAGE_MARKER_RE = /^\{\{image:([A-Za-z0-9_-]{6,64})\}\}$/;

/** A paragraph's worth of text lines, or one picture the markers named. */
export type MessageBlock = { kind: "text"; lines: string[] } | { kind: "image"; token: string; alt?: string };

/** Build the marker text the picker inserts for one picture. */
export function imageMarker(token: string): string {
  return `{{image:${token}}}`;
}

/** Every library token a message references, in order (duplicates collapsed). */
export function messageImageTokens(message: string): string[] {
  const tokens: string[] = [];
  for (const line of message.replace(/\r\n/g, "\n").split("\n")) {
    const token = IMAGE_MARKER_RE.exec(line.trim())?.[1];
    if (token && !tokens.includes(token)) tokens.push(token);
  }
  return tokens;
}

/**
 * The URL a preview loads a picture from — the serving path, relative, so the
 * browser reaches it through the dev proxy exactly as it will through
 * Traefik. Emails themselves carry the absolute URL; a preview has a site to
 * resolve a relative path against.
 */
export function emailImageSrc(token: string): string {
  return `${EMAIL_IMAGE_PATH}${token}`;
}

/**
 * The library token behind an `<img>` src, or null.
 *
 * The src counts only when its pathname is `/api/email-images/<token>`; the
 * host is ignored. The preview reloads the bytes from our own path, so a
 * foreign src can never be loaded from a stored body.
 */
export function emailImageFromSrc(src: string | null): string | null {
  if (!src) return null;
  let pathname: string;
  try {
    pathname = new URL(src, window.location.origin).pathname;
  } catch {
    return null;
  }
  if (!pathname.startsWith(EMAIL_IMAGE_PATH)) return null;
  const token = pathname.slice(EMAIL_IMAGE_PATH.length);
  return /^[A-Za-z0-9_-]{6,64}$/.test(token) ? token : null;
}

/**
 * Append a paragraph's text lines as one block — skipping a run that carries
 * no words at all, so a picture standing on its own line isn't wrapped in two
 * empty paragraphs.
 *
 * Empty lines at the *edges* of the run are dropped too: the `<br/>` beside a
 * picture is layout, not a blank line the recipient sees (the blank lines
 * inside a paragraph are content and survive). The server never emits a
 * trailing `<br/>`, so trimming the end costs nothing.
 */
function pushTextBlock(blocks: MessageBlock[], lines: string[]): void {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start] === "") start += 1;
  while (end > start && lines[end - 1] === "") end -= 1;
  if (end > start) blocks.push({ kind: "text", lines: lines.slice(start, end) });
}

/**
 * A composed message, split into the blocks its previews render: text
 * paragraphs (their lines keep the breaks) and the pictures the markers name,
 * in order. Follows app/mail.py::render_custom_message_html's paragraph
 * rules — blank lines split paragraphs, single newlines stay as line breaks,
 * and a whole-line marker becomes a picture — except that text around a
 * marker becomes its own block where the server keeps it inline, so mixed
 * paragraphs render slightly looser than the send. A marker the caller can't
 * resolve still becomes an image block, so a preview shows the gap the
 * recipient would see rather than the raw marker text.
 */
export function parseMessageBlocks(message: string): MessageBlock[] {
  const paragraphs = message
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .filter((p) => p.trim().length > 0);
  const blocks: MessageBlock[] = [];
  for (const paragraph of paragraphs) {
    const lines: string[] = [];
    for (const line of paragraph.split("\n")) {
      const token = IMAGE_MARKER_RE.exec(line.trim())?.[1];
      if (!token) {
        lines.push(line);
        continue;
      }
      // A picture stands on its own line — flush the text around it.
      pushTextBlock(blocks, lines);
      lines.length = 0;
      blocks.push({ kind: "image", token });
    }
    pushTextBlock(blocks, lines);
  }
  return blocks;
}

/** Tokens a message references that the library can't resolve. */
export function missingImageTokens(message: string, available: ReadonlySet<string>): string[] {
  return messageImageTokens(message).filter((token) => !available.has(token));
}

/** Message cap every composer enforces — mirrors the backend's `message` max_length. */
export const MESSAGE_MAX_LENGTH = 5000;

/**
 * Room a marker insertion can need: the widest marker the regex accepts
 * (74 chars) plus the newline padding around it. Insertion is disabled when
 * the message has less room left than this, so inserting can never push the
 * message past MESSAGE_MAX_LENGTH.
 */
const MARKER_INSERT_RESERVE = 76;

/** Whether a marker still fits under MESSAGE_MAX_LENGTH. */
export function canInsertImageMarker(message: string): boolean {
  return message.length + MARKER_INSERT_RESERVE <= MESSAGE_MAX_LENGTH;
}

/**
 * Place a marker in a message at a caret position.
 *
 * A marker only counts on a line of its own (see IMAGE_MARKER_RE), so the
 * inserted text is padded with newlines to give it one, and the caret lands
 * after it. Pure string work so the composers stay thin and this is testable.
 */
export function insertImageMarker(message: string, marker: string, caret: number | null): { message: string; caret: number } {
  const at = caret === null ? message.length : Math.min(Math.max(caret, 0), message.length);
  const before = message.slice(0, at);
  const after = message.slice(at);
  const needsLeading = before.length > 0 && !before.endsWith("\n");
  const needsTrailing = after.length > 0 && !after.startsWith("\n");
  const inserted = `${needsLeading ? "\n" : ""}${marker}${needsTrailing ? "\n" : ""}`;
  return { message: before + inserted + after, caret: before.length + inserted.length };
}

/**
 * Parse a saved email body (SentEmail.body_html) into the blocks the history
 * view renders.
 *
 * Only custom messages save their body, so the saved HTML is always the
 * server's custom-message rendering (app/mail.py::render_custom_message_html):
 * `<p>` paragraphs whose escaped text lines are joined with `<br/>`, except
 * that a line which was an image marker is the server's own `<img>` tag. It is
 * parsed with DOMParser — which never executes anything — and re-rendered as
 * React nodes: the frontend never injects raw HTML. Inline elements (should
 * not occur in custom bodies) flatten to their text, so the view shows the
 * email's words (not its emphasis); a picture outside our own serving path is
 * dropped rather than loaded.
 */
export function parseBodyHtml(bodyHtml: string): MessageBlock[] {
  const doc = new DOMParser().parseFromString(bodyHtml, "text/html");
  const blocks: MessageBlock[] = [];
  for (const p of Array.from(doc.body.querySelectorAll("p"))) {
    const lines: string[] = [];
    let current = "";
    for (const node of Array.from(p.childNodes)) {
      const token = node instanceof HTMLImageElement ? emailImageFromSrc(node.getAttribute("src")) : null;
      if (node instanceof HTMLImageElement && token) {
        // A picture stands on its own line — flush the text before it.
        pushTextBlock(blocks, [...lines, current]);
        lines.length = 0;
        current = "";
        blocks.push({ kind: "image", token, alt: node.getAttribute("alt") ?? undefined });
        continue;
      }
      if (node instanceof HTMLBRElement) {
        lines.push(current);
        current = "";
      } else {
        // Text nodes and any inline element (<strong>, etc.) — flatten to text
        current += node.textContent ?? "";
      }
    }
    pushTextBlock(blocks, [...lines, current]);
  }
  return blocks;
}
