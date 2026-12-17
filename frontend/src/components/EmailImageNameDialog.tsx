/**
 * EmailImageNameDialog — the picture-name prompt.
 *
 * One dialog, two moments an admin names a picture: uploading one (the
 * Images tab and the composer's picture picker both ask before the upload
 * goes through) and relabeling one already in the library (a card's Rename).
 * Sharing it keeps the field, its helper text, and the Escape handling from
 * drifting between the three places.
 *
 * The name is more than a label: it becomes the picture's alt text in an
 * email, so a recipient whose client blocks remote images still reads what
 * the picture showed — which is why asking at upload time is the point,
 * rather than a rename the admin has to remember afterward.
 */

import { useDialogEscape } from "../hooks/useDialogEscape";
import { EMAIL_IMAGE_LABEL_MAX_LENGTH } from "../lib/emailPreview";
import { Button } from "./Button";
import { FormField } from "./FormField";

export interface EmailImageNameDialogProps {
  /** The current name (the field starts here). */
  label: string;
  loading?: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  /** Dialog heading and accessible name (default: "Rename image"). */
  title?: string;
  /** Confirm-button label (default: "Save"). */
  submitLabel?: string;
}

export function EmailImageNameDialog({
  label,
  loading = false,
  onChange,
  onSubmit,
  onCancel,
  title = "Rename image",
  submitLabel = "Save",
}: EmailImageNameDialogProps) {
  useDialogEscape(true, onCancel);

  return (
    <div className="pointer-events-auto fixed inset-0 z-[70] flex items-center justify-center bg-black/30 px-4" role="presentation">
      <form
        className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <h3 className="mb-4 text-base font-semibold text-gray-900">{title}</h3>
        <FormField
          label="Name"
          fieldProps={{
            value: label,
            onChange: (e: React.ChangeEvent<HTMLInputElement>) => onChange(e.target.value),
            required: true,
            autoFocus: true,
            autoComplete: "off",
            maxLength: EMAIL_IMAGE_LABEL_MAX_LENGTH,
          }}
        />
        <p className="mt-1 text-xs text-gray-500">
          This name is the picture's description in an email — what a recipient sees if their mail client blocks images.
        </p>
        <div className="mt-4 flex justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" loading={loading} disabled={label.trim().length === 0}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </div>
  );
}
