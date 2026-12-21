import { type ChangeEvent, useRef, useState } from "react";
import { useDialogEscape } from "../hooks/useDialogEscape";
import type { AdminClaim, UserDropdownItem } from "../types";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { FormField } from "./FormField";
import { Spinner } from "./Spinner";

interface ReassignDonorDialogProps {
  open: boolean;
  /** The sponsorship being moved; null when closed. */
  claim: AdminClaim | null;
  /** Claim-capable users, excluding the current donor. */
  options: UserDropdownItem[];
  optionsLoading?: boolean;
  /** The donor list failed to load — show an error instead of an empty picker. */
  optionsError?: boolean;
  onSubmit: (donorUserId: number) => void;
  onCancel: () => void;
  loading: boolean;
}

/**
 * ReassignDonorDialog — pick a new donor, then confirm through a warning
 * dialog. The two steps keep a stray click from moving a sponsorship.
 */
export function ReassignDonorDialog({
  open,
  claim,
  options,
  optionsLoading = false,
  optionsError = false,
  onSubmit,
  onCancel,
  loading,
}: ReassignDonorDialogProps) {
  const [picked, setPicked] = useState("");
  const [confirming, setConfirming] = useState(false);

  // Escape dismisses the picker; while confirming, the ConfirmDialog is
  // topmost in useDialogEscape's stack and answers instead.
  useDialogEscape(open, onCancel);

  // A drag ending on the backdrop fires click there — close only when both
  // pointer-down and pointer-up stayed on the backdrop.
  const backdropPressRef = useRef({ down: false, up: false });

  // Reset on open so a stale pick can't leak into a reopened dialog.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPicked("");
      setConfirming(false);
    }
  }

  if (!open || claim === null) return null;

  const pickedDonor = options.find((o) => String(o.id) === picked);

  if (confirming && pickedDonor !== undefined) {
    return (
      <ConfirmDialog
        open
        title={
          <>
            Move the sponsorship for <strong>{claim.family_name}</strong> from <strong>{claim.donor_display_name}</strong> to{" "}
            <strong>{pickedDonor.display_name}</strong>?
          </>
        }
        description="The new donor will see this sponsorship in their sponsorships (and, for an unpaid cash one, in their payment cart), and the previous donor will no longer see it. Thank-you attribution follows the new donor. This cannot be undone except by moving it again."
        onConfirm={() => onSubmit(pickedDonor.id)}
        onCancel={() => setConfirming(false)}
        onDismiss={onCancel}
        loading={loading}
        confirmLabel="Yes, change donor"
        loadingLabel="Changing donor…"
        confirmVariant="danger"
        cancelLabel="Go back"
      />
    );
  }

  const handleBackdropClick = (e: React.MouseEvent) => {
    const press = backdropPressRef.current;
    backdropPressRef.current = { down: false, up: false };
    if (e.target === e.currentTarget && press.down && press.up) onCancel();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4"
      role="presentation"
      onPointerDown={(e) => {
        backdropPressRef.current.down = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        backdropPressRef.current.up = e.target === e.currentTarget;
      }}
      onClick={handleBackdropClick}
    >
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl" role="dialog" aria-modal="true" aria-label="Change donor">
        <p className="mb-4 text-sm font-semibold text-gray-700">
          Change donor for <strong>{claim.family_name}</strong>
        </p>
        <p className="mb-4 text-sm text-gray-600">Currently sponsored by {claim.donor_display_name}.</p>
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="alert">
          <strong>Warning:</strong> moving a sponsorship changes who owns it. The new donor gains access to it (including an unpaid cash
          one&apos;s payment cart) and the previous donor loses it. Only do this if the sponsorship was recorded under the wrong donor.
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (picked !== "") setConfirming(true);
          }}
          className="space-y-3"
        >
          {optionsLoading ? (
            <div className="flex items-center gap-2">
              <Spinner size="sm" />
              <span className="text-sm">Loading…</span>
            </div>
          ) : optionsError ? (
            <p className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
              Couldn&apos;t load donors. Close and try again.
            </p>
          ) : (
            <FormField
              label="New donor"
              as="select"
              fieldProps={{
                value: picked,
                onChange: (e: ChangeEvent<HTMLSelectElement>) => setPicked(e.target.value),
                required: true,
                autoFocus: true,
                autoComplete: "off",
              }}
            >
              <option value="">Select…</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.display_name}
                </option>
              ))}
            </FormField>
          )}

          <div className="flex gap-3 pt-1">
            <Button type="submit" className="flex-1" disabled={picked === "" || optionsLoading || optionsError}>
              Continue
            </Button>
            <Button type="button" variant="secondary" className="flex-1" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
