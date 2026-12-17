/**
 * EmailImagePicker — pick a library picture to insert into a composed message.
 *
 * A modal over whichever composer opened it (the compose drawer, the campaign
 * dialog, the reply dialog): the library's pictures with their names, a search
 * box for a long library, and an upload affordance so a picture can be added
 * without leaving the message being written. Choosing one hands the caller the
 * marker text to insert (`onInsert`); the caller owns the textarea and decides
 * where it lands (see `useMessageMarkerInsert`).
 *
 * Uploading and deleting happen here as well as on the Emails page's Images
 * tab, because the moment an admin thinks "I need a picture of the dropoff" is
 * mid-message. Both go through `useEmailImageLibrary` and render the same
 * EmailImageCard, so an upload is immediately insertable and a delete surfaces
 * as the message's own missing-image warning. Uploading asks for the picture's
 * name first (EmailImageNameDialog, pre-filled from the filename) — the name
 * is the email's alt text, chosen at the moment the picture is picked.
 */

import { useRef, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { useEmailImageLibrary } from "../hooks/useEmailImageLibrary";
import { imageMarker } from "../lib/emailPreview";
import { imageTypeError, suggestedImageLabel } from "../lib/imageUpload";
import { Button } from "./Button";
import { EmailImageCard } from "./EmailImageCard";
import { EmailImageNameDialog } from "./EmailImageNameDialog";
import { ErrorBox } from "./ErrorBox";
import { FormField } from "./FormField";
import { InlineSpinner } from "./Spinner";

export interface EmailImagePickerProps {
  open: boolean;
  onClose: () => void;
  /** Hand the chosen picture's marker to the composer (it inserts it). */
  onInsert: (marker: string) => void;
}

export function EmailImagePicker({ open, onClose, onInsert }: EmailImagePickerProps) {
  const library = useEmailImageLibrary(open);
  const toast = useToast();
  const [search, setSearch] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The picked file waiting on its name (null = no prompt open).
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [nameDraft, setNameDraft] = useState("");

  // Escape closes the picker — but only while it is topmost, so a confirm
  // dialog stacked on it (delete) takes the key first.
  useDialogEscape(open, onClose);

  if (!open) return null;

  const needle = search.trim().toLowerCase();
  const visible = needle ? library.images.filter((image) => image.label.toLowerCase().includes(needle)) : library.images;

  const handleFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Reset the input so picking the same file twice still fires onChange.
    event.target.value = "";
    if (!file) return;
    const problem = imageTypeError(file);
    if (problem) {
      toast.error(problem);
      return;
    }
    setNameDraft(suggestedImageLabel(file.name));
    setPendingFile(file);
  };

  return (
    // pointer-events-auto: the compose drawer renders this inside a
    // pointer-events-none wrapper (its backdrop is tap-through by design), and
    // a modal that inherits that would let every click fall to the page behind.
    <div className="pointer-events-auto fixed inset-0 z-[60] flex items-center justify-center bg-black/30 px-4" role="presentation">
      <div
        className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white p-6 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Insert image"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-gray-900">Insert image</h3>
            <p className="text-sm text-gray-500">Pick a picture to place in your message.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {library.isError && <ErrorBox message="Could not load the image library." className="mb-4" />}

        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <FormField
              label="Search"
              fieldProps={{
                value: search,
                onChange: (e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value),
                placeholder: "Filter by name…",
                autoComplete: "off",
              }}
            />
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            onChange={handleFile}
            className="hidden"
          />
          <Button
            type="button"
            variant="secondary"
            onClick={() => fileInputRef.current?.click()}
            loading={library.isUploading}
            disabled={library.isUploading}
          >
            {library.isUploading ? "Uploading…" : "Upload image"}
          </Button>
        </div>

        {library.isLoading ? (
          <div className="flex justify-center py-8">
            <InlineSpinner />
          </div>
        ) : library.isError ? null : visible.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">
            {library.images.length === 0 ? "No images yet — upload one to use it in this email." : "No images match that search."}
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {visible.map((image) => (
              <EmailImageCard
                key={image.id}
                image={image}
                library={library}
                onSelect={(picked) => {
                  onInsert(imageMarker(picked.url_token));
                  onClose();
                }}
                thumbnailClassName="mb-2 h-24 w-full rounded object-cover"
              />
            ))}
          </ul>
        )}
      </div>

      {pendingFile && (
        <EmailImageNameDialog
          title="Name your picture"
          submitLabel="Upload"
          label={nameDraft}
          loading={library.isUploading}
          onChange={setNameDraft}
          onSubmit={() =>
            // The point of uploading from here is to use the picture now, so a
            // successful upload lands in the message and closes the picker.
            library.upload(pendingFile, nameDraft, (image) => {
              onInsert(imageMarker(image.url_token));
              setPendingFile(null);
              onClose();
            })
          }
          onCancel={() => setPendingFile(null)}
        />
      )}
    </div>
  );
}
