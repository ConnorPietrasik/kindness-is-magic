import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ActionsDropdown } from "../components/ActionsDropdown";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { DeadlineBanner } from "../components/DeadlineBanner";
import { DraggableTh } from "../components/DraggableTh";
import { HeaderBar } from "../components/HeaderBar";
import { InfoRow } from "../components/InfoRow";
import { MutationErrors } from "../components/MutationErrors";
import { PageError } from "../components/PageError";
import { PageSpinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Th, Tr } from "../components/Table";
import { wishText } from "../components/WishCell";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { type UseColumnOrderResult, useColumnOrder } from "../hooks/useColumnOrder";
import { useDeadlineBanner } from "../hooks/useDeadlineBanner";
import { useDialogEscape } from "../hooks/useDialogEscape";
import { donorCancelClaim, donorFulfillClaim, donorGetClaim, donorUpdateClaim } from "../lib/api";
import { PAYMENT_REASSURANCE_COPY } from "../lib/constants";
import {
  adminClaims,
  adminPackingSlips,
  adminWishCards,
  adminWishes,
  donorCart,
  donorClaim,
  donorClaims,
  familyWishList,
  publicFamilies,
  thankYouDonors,
} from "../lib/queryKeys";
import { ROUTES } from "../lib/routes";
import { formatDateTime } from "../lib/utils";
import type { CommitmentType, DonorWishSummary, FamilyClaimDetail, FamilyClaimUpdate, PersonRole } from "../types";
import { fulfillBlockedReason, getClaimStatus, isFulfillable, isPendingCash, personRoleLabel } from "../types";

export default function DonorClaimDetail() {
  const { id } = useParams<{ id: string }>();
  const claimId = id ? parseInt(id, 10) : NaN;
  const { user, isAdmin } = useAuth();
  const navigate = useNavigate();

  const giftDropoffDeadline = useDeadlineBanner("gift_dropoff");

  // User column order for the members & wishes table.
  const columnOrder = useColumnOrder("donorClaimWishes");

  const { data, isLoading, isError, error } = useQuery({
    queryKey: donorClaim(claimId),
    queryFn: () => donorGetClaim(claimId),
    enabled: !Number.isNaN(claimId),
  });

  if (isLoading) return <PageSpinner />;

  if (isError || !data) {
    return (
      <div className="min-h-screen bg-slate-50">
        <HeaderBar left={<BackToClaims />} />
        <PageError
          error={error}
          heading="Unable to Load Sponsorship"
          fallback="This sponsorship doesn't exist or you don't have access."
          to={isAdmin ? ROUTES.ADMIN_SPONSORSHIPS : ROUTES.DONOR_CLAIMS}
          linkLabel={isAdmin ? "← Back to sponsorships" : "← Back to my sponsorships"}
        />
      </div>
    );
  }

  const isOwner = user?.id === data.donor_user_id;
  const canAct = isOwner || isAdmin;

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar left={<BackToClaims />} />

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {/* Claim header */}
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-gray-900">
              {data.family.display_id === "0" ? `Family #${data.family.id}` : data.family.display_id}
            </h2>
            {data.family.bio && <p className="mt-1 text-gray-600">{data.family.bio}</p>}
            <div className="mt-2 flex items-center gap-3 text-sm text-gray-500">
              <span>
                {data.family.person_count} {data.family.person_count === 1 ? "member" : "members"}
              </span>
              {data.family.min_age != null && <span>Ages {formatAgeRange(data.family.min_age, data.family.max_age)}</span>}
            </div>
          </div>

          {canAct && <ClaimActionsMenu claim={data} isOwner={isOwner} isAdmin={isAdmin} />}
        </div>

        {/* The claim outlives its family: if the family was deleted, its
            members/wishes were cascade-deleted with it — say so instead of
            leaving a bare empty list. */}
        {data.family.deleted && (
          <div className="mb-6 rounded-xl border border-gray-300 bg-gray-100 p-4">
            <p className="text-sm font-semibold text-gray-800">This family has been deleted.</p>
            <p className="mt-1 text-sm text-gray-600">
              Its members and wishes are no longer shown. The sponsorship is kept for the record.
            </p>
          </div>
        )}

        {/* ── Gift drop-off deadline banner ──────────────────── */}
        <DeadlineBanner result={giftDropoffDeadline} />

        {/* Cash payment state — awaiting payment / paid */}
        {isPendingCash(data) && (
          <div className="mb-6 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm text-amber-800">{PAYMENT_REASSURANCE_COPY}</p>
            {isOwner && (
              <Button className="mt-3" onClick={() => navigate(ROUTES.DONOR_CART)}>
                Go to cart & checkout
              </Button>
            )}
          </div>
        )}

        {/* Claim info card */}
        <Card className="mb-6">
          <h3 className="mb-3 text-base font-semibold text-gray-900">Sponsorship Details</h3>
          <div className="grid gap-x-8 sm:grid-cols-2">
            <InfoRow
              adjacent
              label="Status"
              value={
                isPendingCash(data) ? (
                  <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">
                    Awaiting payment
                  </span>
                ) : (
                  <StatusBadge status={getClaimStatus(data.fulfilled_at)} />
                )
              }
            />
            <InfoRow adjacent label="Commitment" value={<CommitmentBadge type={data.commitment_type} />} />
            <InfoRow adjacent label="Created" value={formatDateTime(data.created_at)} />
            <InfoRow adjacent label="Fulfilled" value={data.fulfilled_at ? formatDateTime(data.fulfilled_at) : "—"} />
            {isPendingCash(data) && data.payment_expires_at != null && (
              <InfoRow
                adjacent
                label="Payment expires"
                value={`${formatDateTime(data.payment_expires_at)}${new Date(data.payment_expires_at).getTime() < Date.now() ? " (window closed)" : ""}`}
              />
            )}
            {data.commitment_type === "cash" && data.paid_at != null && (
              <InfoRow
                adjacent
                label="Paid"
                value={`${formatDateTime(data.paid_at)}${data.includes_groceries ? " · incl. groceries" : ""}`}
              />
            )}
            {data.commitment_type === "cash" && data.paid_at == null && data.includes_groceries && (
              <InfoRow adjacent label="Groceries" value="Included" />
            )}
            {data.notes && (
              <div className="sm:col-span-2">
                <InfoRow adjacent label="Notes" value={data.notes} />
              </div>
            )}
            {/* Shown to admins even on their own sponsorship. */}
            {(isAdmin || !isOwner) && <InfoRow adjacent label="Donor" value={data.donor_display_name} />}
          </div>
        </Card>

        {/* Family wish — a claim covers the whole family, wish included */}
        {data.family_wish && (
          <div className="mb-6 rounded-xl border border-violet-200 bg-violet-50 p-4">
            <h3 className="text-sm font-semibold text-violet-900">Family Wish</h3>
            <p className="mt-1 text-sm text-violet-800">{data.family_wish.description}</p>
          </div>
        )}

        {/* Wish list */}
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-gray-900">Family Members & Wishes</h3>
          {/* Shown even on empty claims — the persisted order applies to
              every claim's wish table, so it can be reset from any of them. */}
          {!columnOrder.isDefaultOrder && (
            <Button variant="secondary" className="h-8 px-3 text-xs" onClick={columnOrder.resetOrder}>
              Reset order
            </Button>
          )}
        </div>
        {data.people.length === 0 ? (
          <Card className="py-8 text-center text-gray-400">
            {data.family.deleted ? "No members shown — this family has been deleted." : "No family members added yet."}
          </Card>
        ) : (
          <WishTable people={data.people} columnOrder={columnOrder} />
        )}
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Wish Table                                                          */
/* ------------------------------------------------------------------ */

/** The two wish columns must stay adjacent — adult rows span both with one cell. */
const WISH_UNIT = ["practical_wish", "fun_wish"];

const wishHeaders: Record<string, React.ReactNode> = {
  name: "Name",
  age: "Age",
  practical_wish: "Practical Wish",
  fun_wish: "Fun Wish",
};

function WishTable({
  people,
  columnOrder,
}: {
  people: { given_name: string; role: PersonRole; age: number; note: string | null; wishes: DonorWishSummary[] }[];
  columnOrder: UseColumnOrderResult;
}) {
  const { orderedKeys, reorder, moveToEnd, moveBy } = columnOrder;

  const unitFor = (key: string) => (key === "practical_wish" || key === "fun_wish" ? WISH_UNIT : [key]);

  // Resolve the drop target to the outer edge of its unit so the paired
  // wish columns always land adjacent.
  const handleReorder = (dragged: string[], targetKey: string, position: "before" | "after") => {
    const targetUnit = unitFor(targetKey);
    if (position === "before") reorder(dragged, targetUnit[0]!, "before");
    else reorder(dragged, targetUnit[targetUnit.length - 1]!, "after");
  };

  return (
    <Table>
      <TableHead>
        {orderedKeys.map((key) => (
          <DraggableTh key={key} unit={unitFor(key)} onReorder={handleReorder} onMoveBy={moveBy}>
            {wishHeaders[key]}
          </DraggableTh>
        ))}
        {hasNotes(people) && <Th onDropToEnd={moveToEnd}>Note</Th>}
      </TableHead>
      <TableBody>
        {people.map((person, idx) => {
          const practicalOrAdult = person.wishes.find((w) => w.type === "practical" || w.type === "adult");
          const fun = person.wishes.find((w) => w.type === "fun");
          const isAdult = person.age >= 18;
          const personCells: Record<string, React.ReactNode> = {
            name: (
              <Td className="font-medium text-gray-900">
                {personRoleLabel(person.role)} {person.given_name}
              </Td>
            ),
            age: <Td>{person.age}</Td>,
            practical_wish: isAdult ? (
              <Td colSpan={2} className="max-w-xs">
                {practicalOrAdult ? wishText(practicalOrAdult) : "—"}
              </Td>
            ) : (
              <Td className="max-w-xs">{practicalOrAdult ? wishText(practicalOrAdult) : "—"}</Td>
            ),
            fun_wish: isAdult ? null : <Td className="max-w-xs">{fun ? wishText(fun) : "—"}</Td>,
          };
          return (
            <Tr key={idx}>
              {orderedKeys.map((key) => (
                <Fragment key={key}>{personCells[key]}</Fragment>
              ))}
              {hasNotes(people) && <Td className="max-w-xs text-gray-500">{person.note ?? "—"}</Td>}
            </Tr>
          );
        })}
      </TableBody>
    </Table>
  );
}

/* ------------------------------------------------------------------ */
/* Claim Actions Menu                                                  */
/* ------------------------------------------------------------------ */

/**
 * The sponsorship's actions. Admins sponsor families too, so the admin entries
 * never consult ownership — the fulfill endpoint is owner-blind. Edit details
 * is owner-only; Cancel is either.
 */
function ClaimActionsMenu({ claim, isOwner, isAdmin }: { claim: FamilyClaimDetail; isOwner: boolean; isAdmin: boolean }) {
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [showFulfillConfirm, setShowFulfillConfirm] = useState(false);
  const [showEditNotes, setShowEditNotes] = useState(false);
  useDialogEscape(showEditNotes, () => setShowEditNotes(false));
  const [notesValue, setNotesValue] = useState(claim.notes ?? "");
  const [commitmentValue, setCommitmentValue] = useState<CommitmentType>(claim.commitment_type);
  const queryClient = useQueryClient();
  const toast = useToast();

  // Paid sponsorships cannot be cancelled (the backend rejects it) — don't offer it.
  const canCancel = claim.paid_at == null;

  // The family was deleted out from under this claim: "Edit details" 404s on
  // its (deleted) family lookup — don't offer it. Cancel never touches the
  // family, so it stays available (and is the only way to close the claim);
  // an all-hidden menu renders no trigger at all.
  const familyDeleted = claim.family.deleted;

  // The fulfillment gate, shared with the admin sponsorships list so the two
  // surfaces can't drift: a deleted family or an already-fulfilled claim gets
  // no entry at all (the status badge already reads Fulfilled). An unpaid cash
  // claim stays offered but disabled with the reason, the way the list's
  // button is — and Cancel sits beside it whenever the payment is missing, so
  // the entry is never the menu's only one.
  const fulfillTitle = fulfillBlockedReason(claim);

  const cancelMut = useMutation({
    mutationFn: () => donorCancelClaim(claim.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: donorClaims });
      queryClient.invalidateQueries({ queryKey: donorClaim(claim.id) });
      queryClient.invalidateQueries({ queryKey: publicFamilies });
      toast.success("Sponsorship cancelled");
    },
  });

  const fulfillMut = useMutation({
    mutationFn: () => donorFulfillClaim(claim.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: donorClaim(claim.id) });
      queryClient.invalidateQueries({ queryKey: donorClaims });
      queryClient.invalidateQueries({ queryKey: adminClaims });
      queryClient.invalidateQueries({ queryKey: thankYouDonors });
      queryClient.invalidateQueries({ queryKey: publicFamilies });
      queryClient.invalidateQueries({ queryKey: familyWishList(claim.family.id) });
      if (claim.commitment_type === "gifts") {
        // Fulfilling stamps received_at on the family's wishes (backend).
        queryClient.invalidateQueries({ queryKey: adminWishes });
        queryClient.invalidateQueries({ queryKey: adminPackingSlips });
        queryClient.invalidateQueries({ queryKey: adminWishCards });
      }
      toast.success("Sponsorship marked as fulfilled");
    },
  });

  const updateMut = useMutation({
    mutationFn: (payload: FamilyClaimUpdate) => donorUpdateClaim(claim.id, payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: donorClaim(claim.id) });
      queryClient.invalidateQueries({ queryKey: donorClaims });
      // A commitment toggle changes the committed cart (gifts→cash enters the
      // payment flow, cash→gifts leaves it)
      queryClient.invalidateQueries({ queryKey: donorCart });
      setShowEditNotes(false);
      toast.success("Sponsorship updated");
    },
  });

  return (
    <>
      <ActionsDropdown
        items={[
          ...(isOwner && !familyDeleted
            ? ([
                {
                  label: "Edit details",
                  onClick: () => {
                    setNotesValue(claim.notes ?? "");
                    setCommitmentValue(claim.commitment_type);
                    setShowEditNotes(true);
                  },
                },
              ] as const)
            : []),
          ...(isAdmin && isFulfillable(claim)
            ? ([
                {
                  label: "Mark fulfilled",
                  disabled: fulfillTitle != null,
                  title: fulfillTitle,
                  onClick: () => setShowFulfillConfirm(true),
                },
              ] as const)
            : []),
          ...(canCancel && (isOwner || isAdmin)
            ? ([
                {
                  label: "Cancel sponsorship",
                  variant: "danger" as const,
                  onClick: () => setShowCancelConfirm(true),
                },
              ] as const)
            : []),
        ].filter(Boolean)}
        disabled={cancelMut.isPending || fulfillMut.isPending || updateMut.isPending}
      />

      {/* Cancel confirmation */}
      <ConfirmDialog
        open={showCancelConfirm}
        title="Cancel this sponsorship?"
        description="The family will become available for others to sponsor."
        onConfirm={() => {
          cancelMut.mutate();
          setShowCancelConfirm(false);
        }}
        onCancel={() => setShowCancelConfirm(false)}
        loading={cancelMut.isPending}
        confirmLabel="Yes, cancel"
        loadingLabel="Cancelling…"
        confirmVariant="danger"
      />

      {/* Fulfill confirmation */}
      <ConfirmDialog
        open={showFulfillConfirm}
        title="Mark sponsorship as fulfilled?"
        description={
          claim.commitment_type === "gifts"
            ? "This indicates the gifts have been received by the organization. The family's wishes will also be marked as received today."
            : "This indicates the cash has been received by the organization."
        }
        onConfirm={() => {
          fulfillMut.mutate();
          setShowFulfillConfirm(false);
        }}
        onCancel={() => setShowFulfillConfirm(false)}
        loading={fulfillMut.isPending}
        confirmLabel="Yes, fulfill"
        loadingLabel="Fulfilling…"
        confirmVariant="success"
      />

      {/* Edit notes/commitment dialog */}
      {showEditNotes && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 px-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow-2xl">
            <h3 className="mb-3 text-base font-semibold text-gray-900">Edit Sponsorship Details</h3>

            {claim.paid_at == null ? (
              <div className="mb-3">
                <label htmlFor="commitment-type" className="mb-1 block text-sm font-medium text-gray-700">
                  Commitment Type
                </label>
                <select
                  id="commitment-type"
                  value={commitmentValue}
                  onChange={(e) => setCommitmentValue(e.target.value as CommitmentType)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none transition-colors focus:border-btn-start focus:ring-2 focus:ring-btn-start/20"
                >
                  <option value="gifts">Gifts</option>
                  <option value="cash">Cash</option>
                </select>
              </div>
            ) : (
              <div className="mb-3">
                <span className="mb-1 block text-sm font-medium text-gray-700">Commitment Type</span>
                <p className="text-sm text-gray-500">{commitmentValue} — locked once the sponsorship is paid.</p>
              </div>
            )}

            <div className="mb-4">
              <label htmlFor="claim-notes" className="mb-1 block text-sm font-medium text-gray-700">
                Notes
              </label>
              <textarea
                id="claim-notes"
                value={notesValue}
                onChange={(e) => setNotesValue(e.target.value)}
                maxLength={500}
                rows={3}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none transition-colors focus:border-btn-start focus:ring-2 focus:ring-btn-start/20"
              />
            </div>

            <div className="flex gap-3">
              <Button
                className="flex-1"
                onClick={() =>
                  updateMut.mutate(
                    // Paid claims can't change type (backend 400s) — send notes only
                    claim.paid_at == null ? { commitment_type: commitmentValue, notes: notesValue || null } : { notes: notesValue || null }
                  )
                }
                loading={updateMut.isPending}
              >
                {updateMut.isPending ? "Saving…" : "Save"}
              </Button>
              <Button variant="secondary" className="flex-1" onClick={() => setShowEditNotes(false)}>
                Cancel
              </Button>
            </div>
            <MutationErrors mutations={[updateMut]} />
          </div>
        </div>
      )}

      <MutationErrors mutations={[cancelMut, fulfillMut]} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function formatAgeRange(minAge: number, maxAge: number | null): string {
  if (maxAge == null || minAge === maxAge) return String(minAge);
  return `${minAge}–${maxAge}`;
}

function hasNotes(people: { note: string | null }[]): boolean {
  return people.some((p) => p.note != null && p.note.length > 0);
}

function BackToClaims() {
  const { isAdmin } = useAuth();
  return (
    <Link
      to={isAdmin ? ROUTES.ADMIN_SPONSORSHIPS : ROUTES.DONOR_CLAIMS}
      className="text-sm text-white/80 transition-colors hover:text-white"
    >
      {isAdmin ? "← Sponsorships" : "← My Sponsorships"}
    </Link>
  );
}

function StatusBadge({ status }: { status: string }) {
  const cls = status === "fulfilled" ? "bg-emerald-100 text-emerald-800" : "bg-blue-100 text-blue-800";
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${cls}`}>{status}</span>;
}

function CommitmentBadge({ type }: { type: string }) {
  const cls = type === "cash" ? "bg-amber-100 text-amber-800" : "bg-purple-100 text-purple-800";
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${cls}`}>{type}</span>;
}
