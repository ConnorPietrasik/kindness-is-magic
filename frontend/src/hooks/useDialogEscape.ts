import { useEffect, useRef } from "react";

/**
 * Open dialogs' tokens in mount order. Every dialog shares the same window
 * Escape listener, so the stack is tracked here (module state): the last one
 * opened is topmost (all overlays are `z-50 fixed` — DOM order is paint
 * order), and only it answers Escape, so stacked dialogs dismiss one at a
 * time instead of both closing on a single keypress.
 */
const openDialogTokens: symbol[] = [];

/**
 * useDialogEscape — close on Escape while `open`, but only when this dialog
 * is the topmost of the stacked open dialogs.
 *
 * The token is stable per instance and the stack effect depends on `open`
 * only, so a parent re-render with a fresh `onClose` never re-pushes the
 * token (which could reorder the stack against the paint order); the latest
 * handler is always the one called.
 */
export function useDialogEscape(open: boolean, onClose: () => void) {
  const tokenRef = useRef<symbol | null>(null);
  if (tokenRef.current === null) tokenRef.current = Symbol("dialog");

  // Latest onClose without a dependency on it (see above).
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const token = tokenRef.current!;
    openDialogTokens.push(token);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openDialogTokens[openDialogTokens.length - 1] === token) {
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      const i = openDialogTokens.indexOf(token);
      if (i !== -1) openDialogTokens.splice(i, 1);
    };
  }, [open]);
}
