/**
 * EmailImagesTab — the "Images" tab of the admin Emails page
 *
 * The picture library: the photos an admin has uploaded for use in the emails
 * they write (a dropoff location, a warehouse front, a parking lot). Composing
 * an email inserts one with "+ Insert image"; this tab is where the library
 * itself is managed — upload, rename, delete.
 *
 * A grid of cards rather than a Table: these rows are pictures, and a table
 * would say nothing a thumbnail doesn't (the Templates tab is the precedent
 * for a tab that previews things instead of listing rows). Each card is an
 * EmailImageCard, so the actions and their confirmation match the composer's
 * picture picker exactly.
 *
 * Uploading asks for the picture's name first (EmailImageNameDialog,
 * pre-filled from the filename) — the name is the email's alt text, so it's
 * chosen at the moment the picture is picked rather than as a rename the
 * admin has to remember afterward.
 *
 * Rendered by AdminEmails; the page owns the shell and the tabs.
 */

import { useRef, useState } from "react";
import { useToast } from "../context/ToastContext";
import { useEmailImageLibrary } from "../hooks/useEmailImageLibrary";
import { imageTypeError, suggestedImageLabel } from "../lib/imageUpload";
import { Button } from "./Button";
import { Card } from "./Card";
import { EmailImageCard } from "./EmailImageCard";
import { EmailImageNameDialog } from "./EmailImageNameDialog";
import { ErrorBox } from "./ErrorBox";
import { FilterInput } from "./FilterInput";
import { InlineSpinner } from "./Spinner";

export function EmailImagesTab() {
  const library = useEmailImageLibrary();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The picked file waiting on its name (null = no prompt open).
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [nameDraft, setNameDraft] = useState("");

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

  const needle = search.trim().toLowerCase();
  const visible = needle ? library.images.filter((image) => image.label.toLowerCase().includes(needle)) : library.images;

  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <FilterInput
          value={search}
          onChange={setSearch}
          placeholder="Filter by name…"
          ariaLabel="Search images"
          className="w-full sm:w-72"
        />
        <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={handleFile} className="hidden" />
        <Button onClick={() => fileInputRef.current?.click()} loading={library.isUploading} disabled={library.isUploading}>
          {library.isUploading ? "Uploading…" : "+ Upload image"}
        </Button>
      </div>

      <p className="mb-4 text-sm text-gray-500">
        Pictures you can drop into an email you compose — a photo of the dropoff location, say. Uploading asks for the picture's name first:
        it becomes the picture's description in the email. They're hosted on our site, so a mail client fetches one when the recipient opens
        the email.
      </p>

      {library.isError && <ErrorBox message="Could not load the image library." className="mb-4" />}

      {library.isLoading ? (
        <div className="flex justify-center py-8">
          <InlineSpinner />
        </div>
      ) : library.isError ? null : visible.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-500">
          {library.images.length === 0 ? "No images yet — upload one to use it in an email." : "No images match that search."}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {visible.map((image) => (
            <EmailImageCard
              key={image.id}
              image={image}
              library={library}
              showMeta
              thumbnailClassName="mb-2 h-32 w-full rounded object-cover"
            />
          ))}
        </ul>
      )}

      {pendingFile && (
        <EmailImageNameDialog
          title="Name your picture"
          submitLabel="Upload"
          label={nameDraft}
          loading={library.isUploading}
          onChange={setNameDraft}
          onSubmit={() => library.upload(pendingFile, nameDraft, () => setPendingFile(null))}
          onCancel={() => setPendingFile(null)}
        />
      )}
    </Card>
  );
}
