/**
 * useMessageMarkerInsert — insert a picture marker into a composed message.
 *
 * Backs the "+ Insert image" button in every composer that writes a message
 * (the compose drawer, the campaign dialog, the reply dialog). It owns the
 * textarea ref and the caret, so a marker lands where the admin's cursor is —
 * on a line of its own, since that is the only place the server reads one —
 * and the caret ends up after what was inserted.
 *
 * The message itself stays plain text: what is inserted is the marker
 * (`{{image:<token>}}`), never an `<img>`. See lib/emailPreview.ts.
 */

import { useCallback, useRef } from "react";
import { insertImageMarker } from "../lib/emailPreview";

export interface MessageMarkerInsert {
  /** Attach to the message textarea. */
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  /** Insert a marker at the caret (appending when the textarea isn't mounted). */
  insertMarker: (marker: string) => void;
}

export function useMessageMarkerInsert(message: string, setMessage: (message: string) => void): MessageMarkerInsert {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // The caret and the setter change identity freely (callers pass inline
  // lambdas), so the callback reads them through a ref instead of re-creating
  // on every render.
  const state = useRef({ message, setMessage });
  state.current = { message, setMessage };

  const insertMarker = useCallback((marker: string) => {
    const element = textareaRef.current;
    const { message: current, setMessage: set } = state.current;
    const result = insertImageMarker(current, marker, element ? element.selectionStart : null);
    set(result.message);
    if (!element) return;
    // The value lands on the next render — put the caret there once it has.
    requestAnimationFrame(() => {
      element.setSelectionRange(result.caret, result.caret);
      element.focus();
    });
  }, []);

  return { textareaRef, insertMarker };
}
