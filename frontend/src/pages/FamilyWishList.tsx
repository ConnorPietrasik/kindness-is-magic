/**
 * Family Wish List — Public Page
 *
 * Displays a family's wish list (family info + per-person wishes).
 * No authentication required. Accessible from admin and referrer views.
 * Shows claim UI for authenticated claim-capable users.
 */

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Button } from "../components/Button";
import { ClaimModal } from "../components/ClaimModal";
import { DeadlineBanner } from "../components/DeadlineBanner";
import { HeaderBar } from "../components/HeaderBar";
import { Logo } from "../components/Logo";
import { PageError } from "../components/PageError";
import { SiteFooter } from "../components/SiteFooter";
import { PageSpinner } from "../components/Spinner";
import { Table, TableBody, TableHead, Td, Th, Tr } from "../components/Table";
import { wishText } from "../components/WishCell";
import { useAuth } from "../context/AuthContext";
import { useDeadlineBanner } from "../hooks/useDeadlineBanner";
import { getFamilyWishList } from "../lib/api";
import { familyWishList } from "../lib/queryKeys";
import { ROUTES, route } from "../lib/routes";
import { personRoleLabel } from "../types";

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function FamilyWishList() {
  const { id } = useParams<{ id: string }>();
  const familyId = id ? parseInt(id, 10) : NaN;
  const { user, isClaimCapable } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  // One-shot flag set by donor self-registration when the user got here by
  // trying to claim this family: open the claim modal on arrival.
  const openClaimRequested = location.state?.openClaim === true;
  const [showClaimModal, setShowClaimModal] = useState(false);

  useEffect(() => {
    if (openClaimRequested && isClaimCapable) {
      setShowClaimModal(true);
    }
  }, [openClaimRequested, isClaimCapable]);

  const closeClaimModal = () => {
    setShowClaimModal(false);
    // Clear the one-shot flag so back/forward navigation doesn't reopen the modal.
    if (openClaimRequested) {
      navigate(location.pathname, { replace: true, state: null });
    }
  };

  const { data, isLoading, isError, error } = useQuery({
    queryKey: familyWishList(familyId),
    queryFn: () => getFamilyWishList(familyId),
    enabled: !Number.isNaN(familyId),
  });

  const giftDropoffDeadline = useDeadlineBanner("gift_dropoff");

  if (isLoading) return <PageSpinner />;

  if (isError || !data) {
    return (
      <div className="flex min-h-screen flex-col bg-slate-50">
        <HeaderBar className="no-print" left={<BackToFamilies />} />
        <PageError
          error={error}
          heading="Unable to Load Wish List"
          fallback="This wish list doesn't exist or has been removed."
          to={ROUTES.ROOT}
          linkLabel="← Back to home"
        />

        <SiteFooter />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <HeaderBar className="no-print" left={<BackToFamilies />} />

      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        {/* Branded header — print only */}
        <div className="print-only mb-6 items-center gap-4 border-b border-gray-200 pb-4">
          <Logo className="h-14 w-14" />
          <div className="text-left">
            <div className="flex items-baseline gap-2 text-lg font-bold text-gray-900">
              <span className="font-medium text-gray-500">Family ID:</span>
              {data.display_id}
            </div>
            <div className="text-sm text-gray-500">Kindness is Magic — Family Wish List</div>
          </div>
        </div>

        {/* Family header */}
        <div className="mb-8">
          <div className="no-print flex items-start justify-between gap-4">
            <h2 className="flex items-baseline gap-2 text-2xl font-bold tracking-tight text-gray-900">
              <span className="text-base font-medium text-gray-500">Family ID:</span>
              {data.display_id}
              {data.cash_only && (
                <span className="text-sm font-medium text-sky-700" title="Shopping has started — this family is cash-only">
                  (already shopping)
                </span>
              )}
            </h2>
            <Link to={route.familyWishCards(familyId)} className="shrink-0 text-sm font-medium text-violet-600 hover:underline">
              Print wish cards →
            </Link>
          </div>
          {data.bio && <p className="mt-2 text-gray-600">{data.bio}</p>}
          {data.family_wish && (
            <div className="mt-4 rounded-xl border border-violet-200 bg-violet-50 p-4">
              <h3 className="text-sm font-semibold text-violet-900">Family Wish</h3>
              <p className="mt-1 text-sm text-violet-800">{data.family_wish.description}</p>
            </div>
          )}
        </div>

        {/* People wishes */}
        <h3 className="mb-3 text-base font-semibold text-gray-900">Family Members</h3>

        {data.people.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white py-8 text-center text-gray-400 shadow-sm">
            No family members added yet.
          </div>
        ) : (
          <Table>
            <TableHead>
              <Th>Name</Th>
              <Th>Age</Th>
              <Th>Practical Wish</Th>
              <Th>Fun Wish</Th>
              {hasNotes(data.people) && <Th>Note</Th>}
            </TableHead>
            <TableBody>
              {data.people.map((person, idx) => {
                const practicalOrAdult = person.wishes.find((w) => w.type === "practical" || w.type === "adult");
                const fun = person.wishes.find((w) => w.type === "fun");
                const isAdult = person.age >= 18;
                return (
                  <Tr key={idx}>
                    <Td className="font-medium text-gray-900">
                      {personRoleLabel(person.role)} {person.given_name}
                    </Td>
                    <Td>{person.age}</Td>
                    {isAdult ? (
                      <Td colSpan={2} className="max-w-xs">
                        {practicalOrAdult ? wishText(practicalOrAdult) : "—"}
                      </Td>
                    ) : (
                      <>
                        <Td className="max-w-xs">{practicalOrAdult ? wishText(practicalOrAdult) : "—"}</Td>
                        <Td className="max-w-xs">{fun ? wishText(fun) : "—"}</Td>
                      </>
                    )}
                    {hasNotes(data.people) && <Td className="max-w-xs text-gray-500">{person.note ?? "—"}</Td>}
                  </Tr>
                );
              })}
            </TableBody>
          </Table>
        )}

        {/* Gift drop-off deadline (near the sponsor CTA; print views omit it) */}
        <DeadlineBanner result={giftDropoffDeadline} className="no-print mt-8" />

        {/* Claim section */}
        <div className="mt-8">
          {data.claim_status ? (
            // Already sponsored (or fulfilled) — shown to ALL visitors so no
            // one is surprised by the "already sponsored" 409 when claiming
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-emerald-800">
                  {data.claimed_by_current_user
                    ? data.claim_status === "pending"
                      ? "You are sponsoring this family — payment pending"
                      : data.claim_status === "active"
                        ? "You are sponsoring this family"
                        : "Your sponsorship of this family is fulfilled"
                    : data.claim_status === "active"
                      ? "This family is already sponsored"
                      : "This family's sponsorship has been fulfilled"}
                </span>
                {data.claimed_by_current_user && data.claim_id != null && (
                  <Link to={route.donorClaimDetail(data.claim_id)} className="text-sm font-medium text-emerald-700 hover:underline">
                    View sponsorship details →
                  </Link>
                )}
              </div>
            </div>
          ) : user && isClaimCapable ? (
            // Claim-capable, not yet claimed
            <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
              <p className="mb-3 text-sm text-gray-600">Would you like to sponsor this family and help fulfill their wishes?</p>
              <Button onClick={() => setShowClaimModal(true)}>Sponsor this family</Button>
            </div>
          ) : user ? // Authenticated but not claim-capable (family role) — no UI
          null : (
            // Not authenticated — show sign in / register prompt
            <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
              <p className="mb-3 text-sm text-gray-600">
                Sign in or create a free account to sponsor this family and help fulfill their wishes.
              </p>
              <Button onClick={() => setShowClaimModal(true)}>Sponsor this family</Button>
            </div>
          )}
        </div>
      </main>

      <SiteFooter />

      {/* Claim modal */}
      <ClaimModal
        familyId={familyId}
        open={showClaimModal}
        onClose={closeClaimModal}
        currentLocation={location}
        cashOnly={data.cash_only}
      />

      {/* Print styles */}
      <style>{`
        .print-only { display: none; }
        @media print {
          .no-print { display: none !important; }
          .print-only { display: flex !important; }
          body { background: white; }
          table { border-collapse: collapse !important; }
          th, td { border: 1px solid #d1d5db !important; padding: 0.5rem !important; box-shadow: none !important; }
        }
      `}</style>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function hasNotes(people: { note: string | null }[]): boolean {
  return people.some((p) => p.note != null && p.note.length > 0);
}

function BackToFamilies() {
  return (
    <Link to={ROUTES.PUBLIC_FAMILIES} className="no-print text-sm text-white/80 transition-colors hover:text-white">
      ← Back
    </Link>
  );
}
