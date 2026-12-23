/** Family Dashboard */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DeadlineBanner } from "../components/DeadlineBanner";
import { defaultFamilyForm } from "../components/defaults";
import { ErrorBox } from "../components/ErrorBox";
import { FamilyForm } from "../components/FamilyForm";
import { FamilyLockBanner } from "../components/FamilyLockBanner";
import { FormField } from "../components/FormField";
import { BackLink, HeaderBar } from "../components/HeaderBar";
import { InfoRow } from "../components/InfoRow";
import { MutationErrors } from "../components/MutationErrors";
import { InlineSpinner, PageSpinner } from "../components/Spinner";
import { useToast } from "../context/ToastContext";
import { useDeadlineBanner } from "../hooks/useDeadlineBanner";
import {
  cancelFamilyReview,
  familyCreateThankYouPhoto,
  familyDeleteThankYouPhoto,
  familyListThankYouPhotos,
  getFamilyMe,
  patchFamilyMe,
  requestFamilyReview,
} from "../lib/api";
import { emailImageSrc } from "../lib/emailPreview";
import { imageTypeError, prepareEmailImage } from "../lib/imageUpload";
import { familyMe, familyThankYouPhotos } from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";
import { isFamilyLocked, normalizeUpdatePayload } from "../lib/utils";
import type { FamilyDetail, FamilyPayload, FamilySelfPayload } from "../types";

// COUPLING: mirrors MAX_FAMILY_THANK_YOU_PHOTOS in backend/app/config.py.
const MAX_FAMILY_THANK_YOU_PHOTOS = 6;

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function FamilyDashboard() {
  const queryClient = useQueryClient();
  const toast = useToast();

  const { data: familyInfo, isLoading } = useQuery({
    queryKey: familyMe,
    queryFn: getFamilyMe,
  });

  const familyInfoDeadline = useDeadlineBanner("family_info");

  const updateSelfMut = useMutation({
    mutationFn: patchFamilyMe,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: familyMe });
      setShowEdit(false);
      toast.success("Profile updated");
    },
  });

  const requestReviewMut = useMutation({
    mutationFn: requestFamilyReview,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: familyMe });
      toast.success("Review requested");
    },
  });

  const cancelReviewMut = useMutation({
    mutationFn: cancelFamilyReview,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: familyMe });
      toast.success("Review request cancelled");
    },
  });

  const [showEdit, setShowEdit] = useState(false);

  const isLocked = isFamilyLocked(familyInfo);

  // Thank-you photos — the family's own uploads; admins forward them to sponsors.
  const photosQuery = useQuery({
    queryKey: familyThankYouPhotos,
    queryFn: familyListThankYouPhotos,
  });
  const photos = photosQuery.data?.photos ?? [];
  const [noteDraft, setNoteDraft] = useState("");
  const [deletingPhotoId, setDeletingPhotoId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const uploadMut = useMutation({
    // Per-file: one bad file must not hide the ones that already landed.
    mutationFn: async (vars: { files: File[]; note: string }) => {
      let uploaded = 0;
      for (const file of vars.files) {
        try {
          const prepared = await prepareEmailImage(file);
          await familyCreateThankYouPhoto({ note: vars.note.trim() || null, data_base64: prepared.data_base64 });
          uploaded += 1;
        } catch {
          // Counted below; the next file still gets its turn.
        }
      }
      return { uploaded, failed: vars.files.length - uploaded };
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: familyThankYouPhotos });
    },
    onSuccess: (result) => {
      if (result.uploaded > 0) {
        toast.success(result.uploaded === 1 ? "Thank-you photo added" : `${result.uploaded} thank-you photos added`);
        if (result.failed === 0) setNoteDraft("");
      }
      if (result.failed > 0) {
        toast.error(result.failed === 1 ? "1 photo could not be added" : `${result.failed} photos could not be added`);
      }
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: number) => familyDeleteThankYouPhoto(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: familyThankYouPhotos });
      setDeletingPhotoId(null);
      toast.info("Thank-you photo removed");
    },
  });

  function handlePhotoFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    // Reset first so picking the same file twice still fires onChange.
    const picked = Array.from(input.files ?? []);
    input.value = "";
    if (!picked.length) return;
    const remaining = MAX_FAMILY_THANK_YOU_PHOTOS - photos.length;
    if (remaining <= 0) return;
    const valid = picked.filter((file) => {
      const problem = imageTypeError(file);
      if (problem) {
        toast.error(problem);
        return false;
      }
      return true;
    });
    if (valid.length > remaining) {
      toast.error(`You can share up to ${MAX_FAMILY_THANK_YOU_PHOTOS} thank-you photos — only ${remaining} more fit.`);
    }
    const accepted = valid.slice(0, remaining);
    if (accepted.length) uploadMut.mutate({ files: accepted, note: noteDraft });
  }

  function handleUpdateSelf(formData: FamilyPayload) {
    const normalized = normalizeUpdatePayload(formData, familyInfo as FamilyDetail);
    // Strip referrer_notes — family self-service endpoints don't accept it
    const { referrer_notes: _rn, ...safe } = normalized as { referrer_notes?: string | null };
    updateSelfMut.mutate(safe as FamilySelfPayload);
  }

  function handleRequestReview() {
    requestReviewMut.mutate();
  }

  function handleCancelReview() {
    cancelReviewMut.mutate();
  }

  if (isLoading) return <PageSpinner />;

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar left={<BackLink to={ROUTES.DASHBOARD} label="Dashboard" />} />

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <h2 className="mb-6 text-xl font-bold tracking-tight text-gray-900 sm:text-2xl">Family Dashboard</h2>

        {/* ── Family information deadline banner ─────────────── */}
        <DeadlineBanner result={familyInfoDeadline} />

        {/* ── Pending verification banner (legacy) ────────────── */}
        {familyInfo?.verification_status === "pending" && (
          <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 px-6 py-4 text-sm text-amber-800 shadow-sm">
            Your family is awaiting verification from your referrer. You can still add and edit family members while you wait.
          </div>
        )}

        {/* ── Wish lock state banner ──────────────────────────── */}
        {familyInfo && (
          <FamilyLockBanner
            status={familyInfo.wish_approval_status}
            rejectionReason={familyInfo.wish_rejection_reason}
            onRequestReview={handleRequestReview}
            onCancelReview={handleCancelReview}
            requestMutPending={requestReviewMut.isPending}
            cancelMutPending={cancelReviewMut.isPending}
          />
        )}

        {/* ── Manage people (prominent, shown above profile) ──── */}
        <Link
          to={ROUTES.FAMILY_PEOPLE}
          className={`group mb-6 flex items-center gap-4 rounded-xl border px-6 py-5 shadow-sm transition-all ${
            isLocked
              ? "border-gray-100 bg-gray-50 opacity-60"
              : "border-gray-200 bg-white hover:-translate-y-0.5 hover:border-btn-start/40 hover:shadow-md"
          }`}
          onClick={(e) => {
            if (isLocked) e.preventDefault();
          }}
        >
          <span className="text-3xl">✨</span>
          <span className="flex flex-col">
            <span className={`text-xl font-bold ${isLocked ? "text-gray-400" : "text-gray-900 group-hover:text-btn-start"}`}>
              Manage People
            </span>
            <span className="text-sm text-gray-500">
              {isLocked ? "Locked — contact your referrer to request changes" : "Add, edit, and delete family members and their wishes"}
            </span>
          </span>
        </Link>
        <p className="mb-6 -mt-3 text-xs text-gray-400">
          Not sure what to wish for?{" "}
          <Link to={ROUTES.WISH_LIST_GUIDE} className="text-btn-start hover:underline">
            See the wish list guide
          </Link>
        </p>

        {/* ── Thank-you photos card ───────────────────────────── */}
        <Card className="mb-6">
          <div className="mb-1 flex flex-wrap items-end justify-between gap-3">
            <h3 className="text-base font-semibold text-gray-900">Thank-you photos</h3>
            <div className="flex items-end gap-2">
              <FormField
                label="Note for your sponsor"
                labelSuffix="(optional)"
                fieldProps={{
                  value: noteDraft,
                  onChange: (event: React.ChangeEvent<HTMLInputElement>) => setNoteDraft(event.target.value),
                  placeholder: "Optional — we'll pass it along",
                  autoComplete: "off",
                  // Keep in sync with max_length=500 on FamilyThankYouPhotoCreate.note (backend/app/schemas.py)
                  maxLength: 500,
                  className: "h-9 w-56 rounded-lg border border-gray-300 px-3 text-sm",
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/gif,image/webp"
                multiple
                onChange={handlePhotoFiles}
                className="hidden"
              />
              <Button
                variant="secondary"
                className="h-9 px-3 text-xs"
                loading={uploadMut.isPending}
                disabled={uploadMut.isPending || photos.length >= MAX_FAMILY_THANK_YOU_PHOTOS}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploadMut.isPending ? "Uploading…" : "Add photos"}
              </Button>
            </div>
          </div>
          <p className="mb-4 text-sm text-gray-500">
            Optional: share a photo or a card with your sponsor — the team will pass it along with a thank-you note. Location data is
            stripped from every photo before we store it.
          </p>
          {!photosQuery.isLoading && !photosQuery.isError && (
            <p className="mb-3 text-sm text-gray-500">
              {photos.length} of {MAX_FAMILY_THANK_YOU_PHOTOS} thank-you photos
            </p>
          )}
          {photosQuery.isLoading ? (
            <InlineSpinner />
          ) : photosQuery.isError ? (
            <ErrorBox message="Could not load your thank-you photos." />
          ) : photos.length === 0 ? (
            <p className="text-sm text-gray-400">No photos yet.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {photos.map((photo) => (
                <li key={photo.id} className="rounded-lg border border-gray-200 p-2">
                  <img
                    src={emailImageSrc(photo.url_token)}
                    alt={photo.label}
                    className="mb-1 h-28 w-full rounded object-cover"
                    loading="lazy"
                  />
                  {photo.note && (
                    <span className="block truncate text-xs text-gray-600" title={photo.note}>
                      {photo.note}
                    </span>
                  )}
                  <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => setDeletingPhotoId(photo.id)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <ConfirmDialog
          open={deletingPhotoId !== null}
          title="Remove this photo?"
          description="It's deleted from your sponsor's thank-you options. Photos already forwarded by the team stay with the donor."
          loading={deleteMut.isPending}
          confirmLabel="Yes, remove"
          onConfirm={() => deletingPhotoId !== null && deleteMut.mutate(deletingPhotoId)}
          onCancel={() => setDeletingPhotoId(null)}
        />

        {/* ── Family info card ──────────────────────────────── */}
        <Card className="mb-6">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-base font-semibold text-gray-900">My Family Profile</h3>
            {!isLocked && (
              <Button variant="secondary" className="h-8 px-3 text-xs" onClick={() => setShowEdit(!showEdit)}>
                {showEdit ? "Cancel" : "Edit"}
              </Button>
            )}
          </div>

          {showEdit ? (
            <FamilyForm
              title="Edit Family Profile"
              initial={familyInfo ?? defaultFamilyForm}
              isEdit={true}
              onSubmit={handleUpdateSelf}
              onCancel={() => setShowEdit(false)}
              loading={updateSelfMut.isPending}
            />
          ) : (
            familyInfo && (
              <div className="space-y-0">
                <InfoRow label="Family Name" value={familyInfo.family_name} truncate />
                <InfoRow label="Contact" value={familyInfo.contact_name} truncate />
                <InfoRow label="Family Wish" value={familyInfo.family_wish} truncate />
                <InfoRow label="Bio" value={familyInfo.bio} truncate />
                <InfoRow label="Address" value={familyInfo.address} truncate />
                <InfoRow label="Phone" value={familyInfo.phone_number} truncate />
                <InfoRow label="People Count" value={familyInfo.person_count ?? 0} isLast truncate />
              </div>
            )
          )}
        </Card>

        {/* ── Errors ────────────────────────────────────────── */}
        <MutationErrors mutations={[updateSelfMut, requestReviewMut, cancelReviewMut, uploadMut, deleteMut]} />
      </main>
    </div>
  );
}
