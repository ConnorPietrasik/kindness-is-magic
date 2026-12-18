/** useMessageMarkerInsert — insert a picture marker into a composed message. */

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
