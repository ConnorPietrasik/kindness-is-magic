import { memo, type ReactNode } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape";
import type { ButtonVariant } from "./Button";
import { Button } from "./Button";

interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
  confirmLabel?: ReactNode;
  loadingLabel?: ReactNode;
  confirmVariant?: ButtonVariant;
  cancelLabel?: ReactNode;
  onDismiss?: () => void;
}

/**
 * ConfirmDialog — modal confirmation dialog for destructive actions
 * (and other actions that need explicit user confirmation).
 *
 * @param confirmLabel  Label on the confirm button (default: "Yes, delete")
 * @param loadingLabel  Label while the mutation is in-flight (default: "Deleting…")
 * @param confirmVariant  Button variant (default: "danger")
 * @param cancelLabel  Label on the cancel button (default: "Cancel") — set it when
 *   declining is a choice rather than an abort (e.g. "Leave it with Jane")
 * @param onDismiss  "Back out, do nothing" handler (default: onCancel) — the ✕ and
 *   Escape both call it. Set it when a confirm whose cancel button commits
 *   something needs a way out that commits nothing.
 */
export const ConfirmDialog = memo(function ConfirmDialog({
  open,
  title,
  description,
  onConfirm,
  onCancel,
  loading = false,
  confirmLabel = "Yes, delete",
  loadingLabel = "Deleting…",
  confirmVariant = "danger",
  cancelLabel = "Cancel",
  onDismiss,
}: ConfirmDialogProps) {
  const dismiss = () => (onDismiss ?? onCancel)();

  // Escape and the ✕ both dismiss — never while a mutation is in flight, when
  // the buttons are the only way to answer. Only the topmost of the stacked
  // open dialogs answers (useDialogEscape's shared stack).
  useDialogEscape(open, () => {
    if (!loading) dismiss();
  });

  if (!open) return null;

  // no-print: an open confirm must never print onto (e.g.) a card sheet.
  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl" role="alertdialog" aria-modal="true">
        <div className="mb-4 flex items-start justify-between gap-3">
          <p className="text-sm text-gray-700">
            {title}
            {description && <span className="block text-xs text-gray-500">{description}</span>}
          </p>
          <button
            type="button"
            onClick={dismiss}
            disabled={loading}
            aria-label="Close"
            className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            ✕
          </button>
        </div>
        <div className="flex gap-3">
          <Button variant={confirmVariant} className="flex-1" onClick={onConfirm} loading={loading}>
            {loading ? loadingLabel : confirmLabel}
          </Button>
          <Button variant="secondary" className="flex-1" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
        </div>
      </div>
    </div>
  );
});
