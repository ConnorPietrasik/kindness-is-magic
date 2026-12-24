/** EmailImageCard — one library picture with its Rename and Delete actions. */

import { useState } from "react";
import type { EmailImageLibrary } from "../hooks/useEmailImageLibrary";
import { emailImageSrc } from "../lib/emailPreview";
import { formatBytes, formatDateTime } from "../lib/utils";
import type { EmailImage } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { EmailImageNameDialog } from "./EmailImageNameDialog";

export interface EmailImageCardProps {
  image: EmailImage;
  library: EmailImageLibrary;
  /** Hand the picture back when it's clicked — a composer inserts its marker. */
  onSelect?: (image: EmailImage) => void;
  /** Uploader and upload date under the name (the Images tab shows them). */
  showMeta?: boolean;
  thumbnailClassName: string;
}

export function EmailImageCard({ image, library, onSelect, showMeta = false, thumbnailClassName }: EmailImageCardProps) {
  const [renaming, setRenaming] = useState(false);
  const [renameLabel, setRenameLabel] = useState(image.label);
  const [deleting, setDeleting] = useState(false);

  const picture = (
    <>
      <img src={emailImageSrc(image.url_token)} alt={image.label} className={thumbnailClassName} loading="lazy" />
      <span className="block truncate text-sm font-medium text-gray-800" title={image.label}>
        {image.label}
      </span>
      {image.family_name && (
        <span className="mt-0.5 inline-block truncate rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700">
          Family: {image.family_name}
        </span>
      )}
      {image.donor_consent && (
        <span className="mt-0.5 inline-block truncate rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-medium text-sky-700">
          Sponsor OK
        </span>
      )}
      {image.public_consent && (
        <span className="mt-0.5 inline-block truncate rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
          Public use OK
        </span>
      )}
      <span className="block text-xs text-gray-500">
        {formatBytes(image.size_bytes)}
        {showMeta && image.created_by_name ? ` · ${image.created_by_name}` : ""}
      </span>
      {showMeta && <span className="block text-xs text-gray-400">{formatDateTime(image.created_at)}</span>}
    </>
  );

  return (
    <li className="rounded-lg border border-gray-200 p-2">
      {onSelect ? (
        <button type="button" onClick={() => onSelect(image)} className="block w-full text-left">
          {picture}
        </button>
      ) : (
        picture
      )}
      <div className="mt-2 flex justify-end gap-3 text-xs">
        <button
          type="button"
          className="text-violet-700 hover:underline"
          onClick={() => {
            setRenameLabel(image.label);
            setRenaming(true);
          }}
        >
          Rename
        </button>
        <button type="button" className="text-red-600 hover:underline" onClick={() => setDeleting(true)}>
          Delete
        </button>
      </div>

      {renaming && (
        <EmailImageNameDialog
          label={renameLabel}
          loading={library.isRenaming}
          onChange={setRenameLabel}
          onSubmit={() => library.rename(image.id, renameLabel, () => setRenaming(false))}
          onCancel={() => setRenaming(false)}
        />
      )}

      <ConfirmDialog
        open={deleting}
        title={`Delete “${image.label}”?`}
        description="It's removed from the library. Emails already using it will show a friendly placeholder instead of the picture."
        loading={library.isRemoving}
        onConfirm={() => library.remove(image.id, () => setDeleting(false))}
        onCancel={() => setDeleting(false)}
      />
    </li>
  );
}
