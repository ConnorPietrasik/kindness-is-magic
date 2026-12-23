import { Fragment } from "react";
import { Link } from "react-router-dom";
import { route } from "../lib/routes";
import { deliveryTimeLabel, formatDateTime, formatDay } from "../lib/utils";
import type { FamilyDetail } from "../types";
import { ActionsDropdown } from "./ActionsDropdown";
import { ApprovalBadge } from "./ApprovalBadge";
import { Button } from "./Button";
import { ClaimBadge } from "./ClaimBadge";
import { DeliveryMethodBadge } from "./DeliveryMethodBadge";
import { DisplayId } from "./DisplayId";
import { Td } from "./Table";
import { WishApprovalBadge } from "./WishApprovalBadge";

export interface FamilyTableRowProps {
  family: FamilyDetail;
  /** Ordered visible column keys — cells render in this array's order. */
  visibleColumns: string[];
  /** Whether the row is shown in the deleted tab. */
  isDeletedView: boolean;
  /** True when this row's inline edit form is open (button reads "Done"). */
  isEditing: boolean;
  /** Referrer display-name lookup (optional; falls back to "ID n"). */
  referrerMap?: Record<number, string>;
  /** Link Manage to the people page with ?from=referrer (referrer-scoped view). */
  fromReferrer?: boolean;
  /** Show "View packing slip" in the actions menu (admin families page). */
  showPackingSlipAction?: boolean;
  /** Show "View delivery slip" in the actions menu (admin families page). */
  showDeliverySlipAction?: boolean;
  /** Show the handed-off action in the actions menu (admin families page). */
  showHandedOffAction?: boolean;
  /** Show "Send email" in the actions menu (opens the page's composer). */
  onSendEmail?: (id: number) => void;
  /** Toggles the row's inline edit form (open if closed, close if open). */
  onEdit: (id: number) => void;
  onDelete: (id: number) => void;
  onRestore: (id: number) => void;
  onResetLock: (id: number, familyName: string) => void;
  onFullyApprove: (id: number, familyName: string) => void;
  /** Required when `showPackingSlipAction` is set. */
  onViewPackingSlip?: (id: number) => void;
  /** Required when `showDeliverySlipAction` is set. */
  onViewDeliverySlip?: (id: number) => void;
  /** Opens the handed-off dialog for the family (required when `showHandedOffAction` is set). */
  onHandedOff?: (family: FamilyDetail) => void;
  isDeleting: boolean;
  isRestoring: boolean;
  /** True while an unapprove / fully-approve mutation is in-flight (disables the menu). */
  isLockActionPending: boolean;
}

/**
 * FamilyTableRow — shared data cells + actions column for admin family tables.
 *
 * Renders the `<Td>` cells for a family row in the order of `visibleColumns`,
 * so every admin family table renders identical columns from a shared cell map.
 * The surrounding `<Tr>` (with the approval-status row highlight from
 * `getApprovalStatusRowClass`), any leading cells the page adds ahead of these
 * (the Manage Families selection checkbox), the header, and any expanded edit
 * row stay with the page/table that owns them.
 */
export function FamilyTableRow({
  family: f,
  visibleColumns,
  isDeletedView,
  isEditing,
  referrerMap,
  fromReferrer = false,
  showPackingSlipAction = false,
  showDeliverySlipAction = false,
  showHandedOffAction = false,
  onHandedOff,
  onSendEmail,
  onEdit,
  onDelete,
  onRestore,
  onResetLock,
  onFullyApprove,
  onViewPackingSlip,
  onViewDeliverySlip,
  isDeleting,
  isRestoring,
  isLockActionPending,
}: FamilyTableRowProps) {
  // Shared cell map — pages render these in the order they choose.
  const cells: Record<string, React.ReactNode> = {
    display_id: (
      <Td className="text-xs text-gray-400">
        <DisplayId displayId={f.display_id} familyId={f.id} referrerId={f.referrer_id} />
      </Td>
    ),
    family_name: (
      <Td className={f.deleted_at != null ? "text-gray-400" : ""}>
        {f.family_name}
        {f.deleted_at == null && !isDeletedView && f.wish_approval_status === "fully_approved" && (
          <Link
            to={route.familyWishList(f.id)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="View wish list"
            className="ml-1 text-xs text-gray-400 transition-colors hover:text-violet-600"
            title="View wish list"
          >
            📄
          </Link>
        )}
      </Td>
    ),
    family_wish: <Td>{f.family_wish ?? ""}</Td>,
    bio: <Td className="text-xs text-gray-500">{f.bio ? <span title={f.bio}>{f.bio}</span> : "—"}</Td>,
    contact_name: <Td>{f.contact_name}</Td>,
    referrer_id: (
      <Td>
        {f.referrer_id != null ? (
          <Link to={route.adminReferrerFamilies(f.referrer_id)} className="text-sm text-violet-600 transition-colors hover:text-violet-800">
            {f.referrer_name || referrerMap?.[f.referrer_id] || `ID ${f.referrer_id}`}
          </Link>
        ) : (
          "—"
        )}
      </Td>
    ),
    delivery: <Td>{f.delivery_user_name || (f.delivery_user_id != null ? `ID ${f.delivery_user_id}` : "—")}</Td>,
    delivery_method: <Td>{f.delivery_method ? <DeliveryMethodBadge method={f.delivery_method} /> : "—"}</Td>,
    delivery_date: <Td>{f.delivery_date ? formatDay(f.delivery_date) : "—"}</Td>,
    delivery_time: <Td>{f.delivery_time ? deliveryTimeLabel(f.delivery_time) : "—"}</Td>,
    handed_off_at: <Td>{f.handed_off_at ? formatDateTime(f.handed_off_at) : "—"}</Td>,
    claim: (
      <Td>
        {f.claim_status != null ? (
          <ClaimBadge
            status={f.claim_status}
            commitmentType={f.claim_commitment_type ?? ""}
            donorName={f.claim_donor_name ?? undefined}
            claimId={f.claim_id ?? undefined}
          />
        ) : (
          <span className="text-xs text-gray-400">—</span>
        )}
      </Td>
    ),
    cash_only: (
      <Td>
        {f.cash_only ? (
          <span title="Cash only" role="img" aria-label="Cash only">
            ✅
          </span>
        ) : (
          <span className="text-xs text-gray-400">—</span>
        )}
      </Td>
    ),
    referrer_notes: (
      <Td className="text-xs text-gray-500">{f.referrer_notes ? <span title={f.referrer_notes}>{f.referrer_notes}</span> : "—"}</Td>
    ),
    phone_number: <Td>{f.phone_number || "—"}</Td>,
    address: <Td>{f.address || "—"}</Td>,
    person_count: <Td>{f.person_count ?? 0}</Td>,
    verification_status: (
      <Td>
        <ApprovalBadge status={f.verification_status} />
      </Td>
    ),
    wish_approval_status: (
      <Td>
        <WishApprovalBadge status={f.wish_approval_status} />
      </Td>
    ),
    wish_review_requested_at: (
      <Td className="text-xs text-gray-500">
        {f.wish_review_requested_at ? new Date(f.wish_review_requested_at).toLocaleDateString() : "—"}
      </Td>
    ),
    wish_rejection_reason: <Td className="text-xs text-gray-500">{f.wish_rejection_reason || "—"}</Td>,
  };

  return (
    <>
      {visibleColumns.map((key) => (
        <Fragment key={key}>{cells[key]}</Fragment>
      ))}
      <Td>
        <div className="flex flex-wrap gap-2">
          {!isDeletedView && f.deleted_at == null && (
            <Link
              to={fromReferrer ? `${route.adminFamilyPeople(f.id)}?from=referrer` : route.adminFamilyPeople(f.id)}
              className="inline-flex items-center rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white transition-colors hover:bg-blue-700"
            >
              Manage
            </Link>
          )}
          {!isDeletedView && f.deleted_at == null && (
            <>
              <Button variant="secondary" size="sm" className="px-3 py-1.5 text-xs" onClick={() => onEdit(f.id)}>
                {isEditing ? "Done" : "Edit"}
              </Button>
              <ActionsDropdown
                items={[
                  ...(onSendEmail
                    ? [
                        {
                          label: "Send email",
                          onClick: () => onSendEmail(f.id),
                        },
                      ]
                    : []),
                  ...(showPackingSlipAction && onViewPackingSlip
                    ? [
                        {
                          label: "View packing slip",
                          onClick: () => onViewPackingSlip(f.id),
                        },
                      ]
                    : []),
                  ...(showDeliverySlipAction && onViewDeliverySlip
                    ? [
                        {
                          label: "View delivery slip",
                          onClick: () => onViewDeliverySlip(f.id),
                        },
                      ]
                    : []),
                  ...(f.wish_approval_status !== "entering_wishes"
                    ? [
                        {
                          label: "Unapprove",
                          variant: "secondary" as const,
                          onClick: () => onResetLock(f.id, f.family_name),
                        },
                      ]
                    : []),
                  ...(f.wish_approval_status !== "fully_approved"
                    ? [
                        {
                          label: "Fully approve",
                          onClick: () => onFullyApprove(f.id, f.family_name),
                        },
                      ]
                    : []),
                  ...(showHandedOffAction && onHandedOff
                    ? [
                        {
                          label: f.handed_off_at ? "Change handed-off time" : "Mark handed off",
                          onClick: () => onHandedOff(f),
                        },
                      ]
                    : []),
                  {
                    label: "Delete",
                    variant: "danger" as const,
                    onClick: () => onDelete(f.id),
                  },
                ]}
                disabled={isDeleting || isLockActionPending}
              />
            </>
          )}
          {isDeletedView && (
            <Button variant="secondary" size="sm" className="px-3 py-1.5 text-xs" onClick={() => onRestore(f.id)} disabled={isRestoring}>
              Restore
            </Button>
          )}
        </div>
      </Td>
    </>
  );
}
