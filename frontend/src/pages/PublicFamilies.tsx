/**
 * Public Families Browse Page
 *
 * Lists all fully-approved families as tappable cards for donors.
 * No authentication required — the public entry point is the brochure at /home.
 */

import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Card } from "../components/Card";
import { ClearViewButton } from "../components/ClearViewButton";
import { DeadlineBanner } from "../components/DeadlineBanner";
import { HeaderBar } from "../components/HeaderBar";
import { PageError } from "../components/PageError";
import { Pagination } from "../components/Pagination";
import { SiteFooter } from "../components/SiteFooter";
import { PageSpinner } from "../components/Spinner";
import { useAuth } from "../context/AuthContext";
import { useDeadlineBanner } from "../hooks/useDeadlineBanner";
import { useDebouncedState } from "../hooks/useDebouncedState";
import { usePageClamp, usePagination } from "../hooks/usePagination";
import { listViewKey, usePersistentState } from "../hooks/usePersistentState";
import { donorListClaims, listPublicFamilies, type PublicFamiliesListParams } from "../lib/api";
import { CASH_CLAIM_AMOUNT_USD } from "../lib/constants";
import { DONATE_URL } from "../lib/links";
import { donorClaims, publicFamilies } from "../lib/queryKeys";
import { ROUTES, route } from "../lib/routes";
import { parseNonNegativeInt, sanitizeNonNegativeInt } from "../lib/utils";
import { type FamilyClaimSummary, isPendingCash, type PublicFamilySummary } from "../types";

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Show the milestone banner once this many families are fully sponsored. */
const FULLY_SPONSORED_MILESTONE = 5;

/* ------------------------------------------------------------------ */
/* End-of-season state                                                 */
/* ------------------------------------------------------------------ */

/**
 * Which sponsorship paths are still open, derived from the list's global
 * counts (the same tiering the card markers use):
 *
 * * `starting` — nothing has been fully reviewed yet: no families to list,
 *   none sponsored. The season hasn't begun, so no banner — an empty
 *   in-scope set must not read as "all sponsored".
 * * `open` — the normal season: gift sponsorships are available.
 * * `cashOnly` — families remain, but shopping has started for every one of
 *   them, so only cash sponsorships (and general donations) are.
 * * `allSponsored` — nothing is left to sponsor; gift *and* cash claims are
 *   both refused once a family has a claim, leaving general donations.
 */
type Season = "starting" | "open" | "cashOnly" | "allSponsored";

function seasonFor(inScopeCount: number, availableCount: number, openGiftCount: number): Season {
  if (inScopeCount === 0) return "starting";
  if (availableCount === 0) return "allSponsored";
  return openGiftCount === 0 ? "cashOnly" : "open";
}

/* ------------------------------------------------------------------ */
/* Status banner                                                       */
/* ------------------------------------------------------------------ */

/** `celebrate` for milestone news; `note` for the "already shopping" state —
 *  the sky tone the wish list uses for its "(already shopping)" marker. */
const STATUS_TONES = {
  celebrate: "border-emerald-200 bg-emerald-50 text-emerald-800",
  note: "border-sky-200 bg-sky-50 text-sky-800",
} as const;

function StatusBanner({ tone, children }: { tone: keyof typeof STATUS_TONES; children: ReactNode }) {
  return (
    <div role="status" className={`mb-6 rounded-xl border px-4 py-3 text-sm font-medium ${STATUS_TONES[tone]}`}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sort options                                                        */
/* ------------------------------------------------------------------ */

const SORT_OPTIONS: { value: string | null; label: string }[] = [
  { value: null, label: "Default" },
  { value: "person_count", label: "Family Size ↑" },
  { value: "-person_count", label: "Family Size ↓" },
  { value: "min_age", label: "Youngest ↑" },
  { value: "-min_age", label: "Youngest ↓" },
];
const SORT_CYCLE = ["person_count", "-person_count", "min_age", "-min_age", null] as const;
type SortValue = (typeof SORT_CYCLE)[number];

/* ------------------------------------------------------------------ */
/* Filter state (persisted)                                            */
/* ------------------------------------------------------------------ */

interface FilterState {
  minPersonCount: string;
  maxPersonCount: string;
  sort: SortValue;
}

const DEFAULT_FILTERS: FilterState = {
  minPersonCount: "",
  maxPersonCount: "",
  sort: null,
};

function sanitizeFilters(raw: unknown): Partial<FilterState> {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    // The browse endpoint requires counts >= 1 (the inputs say min=1 too),
    // so a stored "0" must be dropped, not sent as a 422.
    minPersonCount: sanitizeNonNegativeInt(r.minPersonCount, 1),
    maxPersonCount: sanitizeNonNegativeInt(r.maxPersonCount, 1),
    sort: (SORT_CYCLE as readonly (string | null)[]).includes(r.sort as string | null) ? (r.sort as SortValue) : undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */
export default function PublicFamilies() {
  const { isClaimCapable } = useAuth();
  const pagination = usePagination({ storageKey: "publicFamilies", defaultPageSize: 12, pageSizeOptions: [12] });

  // View state (sort, filters, page) is persisted in localStorage so the
  // browse view survives navigating to a wish list and back.
  const [filters, setFilters] = usePersistentState(listViewKey("publicFamilies", "filters"), DEFAULT_FILTERS, sanitizeFilters);

  // "Sponsored by me" section — the claimant's own claims. The list
  // endpoint excludes these families from the grid (server-side), so the
  // section is the only place the claimant's sponsored families render.
  const { data: myClaims } = useQuery({
    queryKey: donorClaims,
    queryFn: () => donorListClaims(),
    enabled: isClaimCapable,
  });

  // Debounced filter values (300ms) gate the API call + page reset; the
  // filters themselves persist to storage on every change.
  const debouncedFilters = useDebouncedState(filters, 300, () => pagination.goToPage(1));

  // Build API params from debounced filters
  const apiParams: PublicFamiliesListParams = {
    page: pagination.page,
    page_size: pagination.pageSize,
    // Guard live-typed values the same way rehydrated ones are guarded: the
    // endpoint requires counts >= 1, so a typed "0"/"-1" is sent as no
    // filter instead of 422-ing the request.
    min_person_count: parseNonNegativeInt(debouncedFilters.minPersonCount, 1),
    max_person_count: parseNonNegativeInt(debouncedFilters.maxPersonCount, 1),
  };
  if (debouncedFilters.sort) apiParams.sort = debouncedFilters.sort;

  const { data, isLoading, isError, error } = useQuery({
    queryKey: [...publicFamilies, apiParams],
    queryFn: () => listPublicFamilies(apiParams),
  });

  // A persisted page can be stale (the list shrank since it was saved) —
  // once the response reports its total, clamp to the last valid page.
  usePageClamp(data ? data.total_pages : 0, pagination.page, pagination.goToPage);

  // Gift drop-off deadline banner (public — the rows feed every role, anonymous
  // included); renders nothing when no dated row is configured.
  const giftDropoffDeadline = useDeadlineBanner("gift_dropoff");

  if (isLoading) return <PageSpinner />;

  if (isError || !data) {
    return (
      <div className="flex min-h-screen flex-col bg-slate-50">
        <HeaderBar />
        <PageError
          error={error}
          heading="Unable to Load Families"
          fallback="Something went wrong. Please try again later."
          to={ROUTES.ROOT}
          linkLabel="← Back to home"
        />

        <SiteFooter />
      </div>
    );
  }

  const handleFilterChange = (key: keyof FilterState, value: string) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
  };

  const cycleSort = () => {
    const currentIndex = SORT_CYCLE.indexOf(debouncedFilters.sort);
    const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % SORT_CYCLE.length : 1;
    const nextSort = SORT_CYCLE[nextIndex] ?? null;
    setFilters((prev) => ({ ...prev, sort: nextSort }));
  };

  const sortLabel = SORT_OPTIONS.find((s) => s.value === debouncedFilters.sort)?.label ?? "Default";

  function handleClearView() {
    setFilters(DEFAULT_FILTERS);
    pagination.reset();
  }

  const isViewNonDefault =
    filters.minPersonCount !== "" ||
    filters.maxPersonCount !== "" ||
    filters.sort !== null ||
    pagination.page !== pagination.defaultPage ||
    pagination.pageSize !== pagination.defaultPageSize;

  // End-of-season state drives both the banner and the ways-to-help block —
  // one condition, so the two can never disagree.
  const season = seasonFor(data.in_scope_count, data.available_count, data.open_gift_count);

  return (
    <div className="flex min-h-screen flex-col bg-slate-50">
      <HeaderBar />

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        {/* Page title */}
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">Families Needing Gifts</h1>
          <p className="mt-1 text-sm text-gray-500">Browse families and view their wish lists to help this holiday season.</p>
        </div>

        {/* End-of-season banner — above the ways-to-help block it explains */}
        {season === "allSponsored" && <StatusBanner tone="celebrate">🎉 All families have been sponsored! 🎉</StatusBanner>}
        {season === "cashOnly" && (
          <StatusBanner tone="note">
            We've started shopping for all the remaining families, but we still welcome cash sponsorships 💰
          </StatusBanner>
        )}

        <WaysToHelp season={season} />

        {/* Gift drop-off deadline (shared display banner; null renders nothing) */}
        <DeadlineBanner result={giftDropoffDeadline} />

        {/* Sponsored by me — the claimant's own claims, above the grid */}
        {myClaims && myClaims.length > 0 && (
          <section aria-label="Sponsored by me" className="mb-6">
            <h2 className="mb-3 text-lg font-bold text-gray-900">Sponsored by me</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {myClaims.map((claim) => (
                <SponsoredClaimCard key={claim.id} claim={claim} />
              ))}
            </div>
          </section>
        )}

        {/* Milestone banner — shown once enough families are fully sponsored */}
        {data.fulfilled_count >= FULLY_SPONSORED_MILESTONE && (
          <StatusBanner tone="celebrate">🎉 {data.fulfilled_count} families fully sponsored so far</StatusBanner>
        )}

        {/* Filter bar */}
        <div className="mb-6 flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-1">
            <label htmlFor="min-person-count" className="text-xs font-medium text-gray-500">
              Min Family Members
            </label>
            <input
              id="min-person-count"
              type="number"
              min={1}
              value={filters.minPersonCount}
              onChange={(e) => handleFilterChange("minPersonCount", e.target.value)}
              className="w-24 rounded-md border border-gray-300 px-2 py-1.5 text-sm focus:border-btn-start focus:outline-none focus:ring-1 focus:ring-btn-start/50"
              autoComplete="off"
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="max-person-count" className="text-xs font-medium text-gray-500">
              Max Family Members
            </label>
            <input
              id="max-person-count"
              type="number"
              min={1}
              value={filters.maxPersonCount}
              onChange={(e) => handleFilterChange("maxPersonCount", e.target.value)}
              className="w-24 rounded-md border border-gray-300 px-2 py-1.5 text-sm focus:border-btn-start focus:outline-none focus:ring-1 focus:ring-btn-start/50"
              autoComplete="off"
            />
          </div>

          <button
            type="button"
            onClick={cycleSort}
            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 focus:border-btn-start focus:outline-none focus:ring-1 focus:ring-btn-start/50"
            aria-label={`Sort: ${sortLabel}`}
          >
            Sort: {sortLabel}
          </button>

          <ClearViewButton isNonDefault={isViewNonDefault} onClear={handleClearView} />
        </div>

        {/* Card indicator legend */}
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true">🎁</span> Open to gift sponsorships
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true">💰</span> Cash sponsorships only (already shopping)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="font-semibold text-emerald-700">(Sponsored)</span> Already sponsored
          </span>
        </div>

        {/* Card grid — the list endpoint already excludes the claimant's
            own sponsored families (they render in the "Sponsored by me"
            section above) */}
        {data.families.length === 0 ? (
          <div className="rounded-xl border border-gray-200 bg-white py-16 text-center shadow-sm">
            <p className="text-gray-500">No families available yet.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.families.map((family) => (
              <FamilyCard key={family.id} family={family} />
            ))}
          </div>
        )}

        {/* Pagination */}
        <Pagination
          page={pagination.page}
          totalPages={data.total_pages}
          total={data.total}
          pageSize={pagination.pageSize}
          onPageChange={pagination.goToPage}
        />
      </main>

      <SiteFooter />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Ways to help                                                        */
/* ------------------------------------------------------------------ */

/**
 * The sponsorship paths still open, keyed off the page's {@link Season}. The
 * gift bullet drops out as soon as shopping has started for every remaining
 * family (a gift claim on such a family is refused), and the cash bullet drops
 * out with it once nothing is left to sponsor — leaving the general donation.
 * `starting` follows the open playbook: nothing is closed, there's just
 * nothing to sponsor yet (the empty grid says so).
 */
function WaysToHelp({ season }: { season: Season }) {
  const giftOpen = season === "open" || season === "starting";
  const cashOpen = season !== "allSponsored";
  const heading = giftOpen && cashOpen ? "Three ways to help" : cashOpen ? "Two ways to help" : "Ways to help";

  return (
    <section aria-label={heading} className="mb-6 rounded-lg bg-slate-100 px-4 py-2.5">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{heading}</p>
      <ul className="mt-1.5 space-y-1 text-sm leading-snug text-gray-600">
        {giftOpen && (
          <li>
            <strong className="font-semibold text-gray-900">Gifts you buy yourself:</strong> browse below and sponsor a family with the
            gifts from their wish list.
          </li>
        )}
        {cashOpen && (
          <li>
            <strong className="font-semibold text-gray-900">Cash sponsorship:</strong>{" "}
            {season === "cashOnly" ? (
              <>
                every family below is already being shopped for — give ${CASH_CLAIM_AMOUNT_USD} and our volunteers put it toward their
                gifts.
              </>
            ) : (
              <>give ${CASH_CLAIM_AMOUNT_USD} that our volunteers use to buy the family's gifts.</>
            )}
          </li>
        )}
        <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <strong className="font-semibold text-gray-900">General donation:</strong>
          <a
            href={DONATE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-md border border-btn-start/40 bg-btn-start/5 px-3 py-1.5 text-sm font-medium text-btn-start hover:bg-btn-start/10"
          >
            Make a general donation
          </a>
          that goes 100% to gifts.
        </li>
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Family Card                                                         */
/* ------------------------------------------------------------------ */

/** Per-card indicator: sponsored families show a green "(Sponsored)"
 *  marker; available families show 🎁 (open to gift sponsorship) or 💰
 *  (cash sponsorships only — shopping for the family has started). */
function CardIndicator({ family }: { family: PublicFamilySummary }) {
  if (family.claim_status != null) {
    return <span className="text-sm font-semibold text-emerald-700">(Sponsored)</span>;
  }
  // role="img" gives the emoji an accessible name (the glyph itself is
  // not reliably announced)
  if (family.cash_only) {
    return (
      <span role="img" aria-label="Cash sponsorships only">
        💰
      </span>
    );
  }
  return (
    <span role="img" aria-label="Open to gift sponsorships">
      🎁
    </span>
  );
}

/** Claim chip on a "Sponsored by me" card (the grid's FamilyCard uses the
 *  CardIndicator instead). */
const CLAIM_CHIP: Record<string, { label: string; cls: string }> = {
  pending: { label: "Awaiting payment", cls: "bg-amber-100 text-amber-800" },
  active: { label: "Sponsored", cls: "bg-emerald-100 text-emerald-800" },
  fulfilled: { label: "Fulfilled", cls: "bg-slate-200 text-slate-600" },
};

function FamilyCard({ family }: { family: PublicFamilySummary }) {
  return (
    <Link to={route.familyWishList(family.id)}>
      <Card className="transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
        <div className="mb-2 flex items-center gap-2">
          <span className="text-sm font-medium text-gray-500">Family ID:</span>
          <span className="text-xl font-bold tracking-tight text-gray-900">{family.display_id}</span>
          <CardIndicator family={family} />
        </div>

        {family.bio && <p className="mb-3 line-clamp-2 text-sm text-gray-600">{family.bio}</p>}

        <div className="flex items-center gap-3 text-xs text-gray-500">
          <span className="font-medium">
            {family.person_count} {family.person_count === 1 ? "member" : "members"}
          </span>

          {family.min_age != null && <span>Ages {formatAgeRange(family.min_age, family.max_age)}</span>}
        </div>
      </Card>
    </Link>
  );
}

function formatAgeRange(minAge: number, maxAge: number | null): string {
  if (maxAge == null || minAge === maxAge) {
    return String(minAge);
  }
  return `${minAge}–${maxAge}`;
}

/* ------------------------------------------------------------------ */
/* Sponsored-by-me card                                                */
/* ------------------------------------------------------------------ */

/** Per-claim chip: pending cash → amber, other active → green, fulfilled → grey. */
function sponsoredClaimChip(claim: FamilyClaimSummary): { label: string; cls: string } {
  if (claim.fulfilled_at != null) return CLAIM_CHIP.fulfilled!;
  if (isPendingCash(claim)) return CLAIM_CHIP.pending!;
  return CLAIM_CHIP.active!;
}

function SponsoredClaimCard({ claim }: { claim: FamilyClaimSummary }) {
  const navigate = useNavigate();
  const chip = sponsoredClaimChip(claim);
  const pending = isPendingCash(claim);

  return (
    <Link to={route.familyWishList(claim.family.id)}>
      <Card className="transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md">
        <div className="mb-2 flex items-center gap-2">
          <span className="text-sm font-medium text-gray-500">Family ID:</span>
          <span className="text-xl font-bold tracking-tight text-gray-900">{claim.family.display_id}</span>
          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${chip.cls}`}>
            {chip.label}
          </span>
        </div>

        {claim.family.bio && <p className="mb-3 line-clamp-2 text-sm text-gray-600">{claim.family.bio}</p>}

        <div className="flex items-center justify-between gap-2 text-xs text-gray-500">
          <span className="font-medium">
            {claim.family.person_count} {claim.family.person_count === 1 ? "member" : "members"}
          </span>
          {claim.family.min_age != null && <span>Ages {formatAgeRange(claim.family.min_age, claim.family.max_age)}</span>}
        </div>

        {pending && (
          <button
            type="button"
            onClick={(e) => {
              // Go to the cart without following the card's wish-list link.
              e.preventDefault();
              e.stopPropagation();
              navigate(ROUTES.DONOR_CART);
            }}
            className="mt-3 inline-block text-xs font-medium text-btn-start hover:underline"
          >
            Go to cart →
          </button>
        )}
      </Card>
    </Link>
  );
}
