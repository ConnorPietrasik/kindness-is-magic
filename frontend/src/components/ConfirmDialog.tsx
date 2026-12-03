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
}

/**
 * ConfirmDialog — modal confirmation dialog for destructive actions
 * (and other actions that need explicit user confirmation).
 *
 * @param confirmLabel  Label on the confirm button (default: "Yes, delete")
 * @param loadingLabel  Label while the mutation is in-flight (default: "Deleting…")
 * @param confirmVariant  Button variant (default: "danger")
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
}: ConfirmDialogProps) {
  // Escape cancels (same as the Cancel button), but only while this dialog
  // is topmost of the stacked open dialogs (useDialogEscape's shared stack —
  // see src/hooks/useDialogEscape.ts). It also gives Escape something to hit
  // when the dialog sits on top of a non-modal drawer (e.g. the email
  // composer): the drawer yields Escape to any open popup instead of closing.
  useDialogEscape(open, onCancel);

  if (!open) return null;

  // no-print: an open confirm must never print onto (e.g.) a card sheet.
  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl" role="alertdialog" aria-modal="true">
        <p className="mb-4 text-sm text-gray-700">
          {title}
          {description && <span className="block text-xs text-gray-500">{description}</span>}
        </p>
        <div className="flex gap-3">
          <Button variant={confirmVariant} className="flex-1" onClick={onConfirm} loading={loading}>
            {loading ? loadingLabel : confirmLabel}
          </Button>
          <Button variant="secondary" className="flex-1" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
});
