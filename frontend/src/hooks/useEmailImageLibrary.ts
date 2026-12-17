/**
 * useEmailImageLibrary — the admin picture library, shared by everything that
 * reads or changes it.
 *
 * One React Query entry (`adminEmailImages`) backs the Emails page's Images
 * tab, the picker every composer opens, and the previews that label a picture
 * by its library name — so an upload made from mid-compose is immediately
 * insertable, and a delete shows up everywhere at once.
 *
 * The mutations live here rather than in each component so the toast wording,
 * the invalidation, and the error handling can't drift between the two places
 * an admin can upload from.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { useToast } from "../context/ToastContext";
import { adminCreateEmailImage, adminDeleteEmailImage, adminListEmailImages, adminUpdateEmailImage } from "../lib/api";
import { prepareEmailImage } from "../lib/imageUpload";
import { adminEmailImages } from "../lib/queryKeys";
import { formatApiError } from "../lib/utils";
import type { EmailImage } from "../types";

/**
 * What an upload carries. The label is the name the admin confirmed in the
 * upload prompt (the callers pre-fill it from the filename via
 * `suggestedImageLabel`); the callback rides along in the mutation variables
 * so a caller can act on the stored row (the composer's picker inserts it)
 * without a second request or a cache read.
 */
interface UploadVariables {
  file: File;
  label: string;
  onUploaded?: (image: EmailImage) => void;
}

/** What a rename carries — the callback rides along the same way. */
interface RenameVariables {
  id: number;
  label: string;
  onRenamed?: (image: EmailImage) => void;
}

/** What a delete carries. */
interface DeleteVariables {
  id: number;
  onDeleted?: (id: number) => void;
}

export interface EmailImageLibrary {
  /** Every picture in the library, newest first. */
  images: EmailImage[];
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  /** The library's tokens — what a composed message's markers are checked against. */
  tokens: Set<string>;
  /** A picture's library name (its alt text in an email); "" when unknown. */
  labelFor: (token: string) => string;
  /** Upload a picked file under *label* (the name the upload prompt
   *  confirmed), downscaling in the browser first — see lib/imageUpload.
   *
   *  *onUploaded* fires with the stored row — the composer's picker uses it to
   *  drop the new picture straight into the message being written. */
  upload: (file: File, label: string, onUploaded?: (image: EmailImage) => void) => void;
  isUploading: boolean;
  /** Relabel a picture — the bytes and its URL never change.
   *
   *  *onRenamed* fires on success so a caller can close whatever opened the
   *  dialog (a failed rename leaves it open, with the error toasted here). */
  rename: (id: number, label: string, onRenamed?: (image: EmailImage) => void) => void;
  isRenaming: boolean;
  /** Delete a picture from the library. Its URL switches to a friendly
   *  placeholder, so a message still carrying it shows the placeholder
   *  instead.
   *
   *  *onDeleted* fires on success, for the same reason as *onRenamed*. */
  remove: (id: number, onDeleted?: (id: number) => void) => void;
  isRemoving: boolean;
}

export function useEmailImageLibrary(enabled = true): EmailImageLibrary {
  const queryClient = useQueryClient();
  const toast = useToast();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: adminEmailImages,
    queryFn: adminListEmailImages,
    enabled,
  });

  const images = data?.images ?? [];
  // Stable identities so callers can safely use these in effect/memo deps.
  const tokens = useMemo(() => new Set((data?.images ?? []).map((image) => image.url_token)), [data]);
  const labelFor = useCallback((token: string) => data?.images.find((image) => image.url_token === token)?.label ?? "", [data]);

  const uploadMut = useMutation({
    mutationFn: async ({ file, label }: UploadVariables) => {
      const prepared = await prepareEmailImage(file);
      const image = await adminCreateEmailImage({
        label,
        data_base64: prepared.data_base64,
      });
      return { image, resized: prepared.resized };
    },
    onSuccess: ({ image, resized }, { onUploaded }) => {
      queryClient.invalidateQueries({ queryKey: adminEmailImages });
      toast.success("Image uploaded");
      if (resized) toast.info("Resized for email — transparency and animation are lost");
      onUploaded?.(image);
    },
    onError: (err: unknown) => toast.error(formatApiError(err, "Failed to upload the image.")),
  });

  const renameMut = useMutation({
    mutationFn: ({ id, label }: RenameVariables) => adminUpdateEmailImage(id, { label }),
    onSuccess: (image, { onRenamed }) => {
      queryClient.invalidateQueries({ queryKey: adminEmailImages });
      toast.success("Image renamed");
      onRenamed?.(image);
    },
    onError: (err: unknown) => toast.error(formatApiError(err, "Failed to rename the image.")),
  });

  const deleteMut = useMutation({
    mutationFn: ({ id }: DeleteVariables) => adminDeleteEmailImage(id),
    onSuccess: (_result, { id, onDeleted }) => {
      queryClient.invalidateQueries({ queryKey: adminEmailImages });
      toast.success("Image deleted");
      onDeleted?.(id);
    },
    onError: (err: unknown) => toast.error(formatApiError(err, "Failed to delete the image.")),
  });

  return {
    images,
    isLoading,
    isError,
    error,
    tokens,
    labelFor,
    upload: (file: File, label: string, onUploaded?: (image: EmailImage) => void) => uploadMut.mutate({ file, label, onUploaded }),
    isUploading: uploadMut.isPending,
    rename: (id: number, label: string, onRenamed?: (image: EmailImage) => void) => renameMut.mutate({ id, label, onRenamed }),
    isRenaming: renameMut.isPending,
    remove: (id: number, onDeleted?: (id: number) => void) => deleteMut.mutate({ id, onDeleted }),
    isRemoving: deleteMut.isPending,
  };
}
