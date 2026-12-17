import { Fragment, useState } from "react";
import { emailImageSrc, type MessageBlock } from "../lib/emailPreview";

export interface MessageBlocksProps {
  /** The blocks from `parseMessageBlocks` / `parseBodyHtml`. */
  blocks: MessageBlock[];
  /**
   * Look up a picture's alt text in the library (the label). Omit it and an
   * image falls back to an empty alt — right for a decorative preview, wrong
   * for anything a screen reader reads aloud.
   */
  altFor?: (token: string) => string;
  /** Shown in place of a picture the library can't resolve (a stale marker). */
  unresolvedLabel?: string;
}

/**
 * MessageBlocks — a composed email message: text paragraphs with their line
 * breaks, and a picture wherever a `{{image:<token>}}` marker stood.
 *
 * Shared by every preview (the compose drawer, the campaign dialog, the reply
 * dialog) and by the sent-email history view, so a preview can't drift from
 * the send. Pictures load from the library's public path — the same bytes a
 * mail client fetches — so what the admin sees is what the donor gets.
 */
export function MessageBlocks({ blocks, altFor, unresolvedLabel }: MessageBlocksProps) {
  return (
    <>
      {blocks.map((block, index) =>
        block.kind === "image" ? (
          <MessageImage key={index} token={block.token} alt={block.alt ?? altFor?.(block.token)} unresolvedLabel={unresolvedLabel} />
        ) : (
          <p key={index} className="mb-3">
            {block.lines.map((line, lineIndex) => (
              <Fragment key={lineIndex}>
                {lineIndex > 0 && <br />}
                {line}
              </Fragment>
            ))}
          </p>
        )
      )}
    </>
  );
}

export interface MessageImageProps {
  token: string;
  alt?: string;
  /** Placeholder text when the picture can't be loaded (a deleted or stale marker). */
  unresolvedLabel?: string;
}

/**
 * One picture inside a message preview.
 *
 * The URL is built from the token alone (`emailImageSrc`), never from
 * anything in the message, so a body can't point a preview at another host.
 * A load failure swaps in a placeholder rather than the browser's broken-image
 * icon: the marker is what the admin typed, and saying so is more useful than
 * an icon. The failure is recorded *per token*, so a preview that re-renders
 * around a different picture doesn't inherit the last one's placeholder.
 */
export function MessageImage({ token, alt = "", unresolvedLabel }: MessageImageProps) {
  const [failedToken, setFailedToken] = useState<string | null>(null);

  if (failedToken === token) {
    return (
      <span className="my-2 block rounded border border-dashed border-gray-300 bg-gray-50 px-3 py-6 text-center text-xs text-gray-500">
        {unresolvedLabel ?? "This image is no longer available."}
      </span>
    );
  }

  return (
    <span className="my-2 block">
      <img src={emailImageSrc(token)} alt={alt} className="max-w-full rounded" loading="lazy" onError={() => setFailedToken(token)} />
    </span>
  );
}
