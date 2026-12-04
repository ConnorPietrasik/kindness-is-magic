/**
 * DisplayId — renders a hierarchical display_id with clickable parts.
 *
 * Family format:  `{referrer_id}-{family_seq}`   (e.g. "2-1")
 * Person format:  `{referrer_id}-{family_seq}-{person_seq}` (e.g. "2-1-1")
 * Wish format:    owner display_id + wish-type suffix — person wishes get a
 *                 bare letter ("2-1-1A"), family wishes get "-F" ("2-1-F").
 *                 The referrer/family parts link as above; the suffix stays
 *                 plain text.
 *
 * The referrer part links to the referrer's families page.
 * The family part links to the family's people page.
 *
 * Special / scoped values are rendered as plain text: PENDING, REJECTED,
 * DELETED, single-segment IDs (scoped positions, "0A"/"1A" wish IDs), and
 * two-segment wish IDs of non-enumerable or scoped owners ("0-F", "1-F") —
 * a real family ID's second segment is always a numeric position, never a
 * wish-type marker.
 */

import { Link } from "react-router-dom";
import { route } from "../lib/routes";

interface DisplayIdProps {
  /** The display_id string from the API (nullable when column filtering omits it). */
  displayId: string | null;
  /** Database ID of the family (used for the family link). */
  familyId: number;
  /**
   * Database ID of the referrer. If omitted, the component attempts to
   * parse it from the first segment of the display_id string.
   */
  referrerId?: number | null;
}

const SPECIAL_VALUES = new Set(["PENDING", "REJECTED", "DELETED"]);

/**
 * Try to extract the referrer_id from a display_id string.
 * Returns the numeric first segment or null if it can't be parsed.
 */
function parseReferrerId(displayId: string): number | null {
  const first = displayId.split("-")[0];
  if (first == null) return null;
  const parsed = parseInt(first, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function DisplayId({ displayId, familyId, referrerId }: DisplayIdProps) {
  if (displayId == null) return <>—</>;
  // Special / scoped values — render as-is
  if (SPECIAL_VALUES.has(displayId) || !displayId.includes("-")) {
    return <>{displayId}</>;
  }

  const segments = displayId.split("-");
  const resolvedReferrerId = referrerId ?? parseReferrerId(displayId);
  const hasReferrerLink = resolvedReferrerId != null && resolvedReferrerId > 0;

  // Family format: "R-F". The second segment is the family's position, so
  // it is numeric; a non-numeric second segment ("0-F" — non-enumerable
  // family, "1-F" — scoped view) marks a wish ID with no enumerable family
  // to link, so it renders as plain text below.
  const secondSegment = segments[1];
  if (segments.length === 2 && secondSegment != null && /^\d+$/.test(secondSegment)) {
    return (
      <>
        {hasReferrerLink ? (
          <Link to={route.adminReferrerFamilies(resolvedReferrerId!)} className="text-violet-600 transition-colors hover:text-violet-800">
            {segments[0]}
          </Link>
        ) : (
          segments[0]
        )}
        -
        <Link to={route.adminFamilyPeople(familyId)} className="text-violet-600 transition-colors hover:text-violet-800">
          {segments[1]}
        </Link>
      </>
    );
  }

  // Person format: "R-F-P" — also matches person wishes "R-F-P{A|B|X}" and
  // family wishes "R-F-F" (the third segment stays plain text either way)
  if (segments.length === 3) {
    return (
      <>
        {hasReferrerLink ? (
          <Link to={route.adminReferrerFamilies(resolvedReferrerId!)} className="text-violet-600 transition-colors hover:text-violet-800">
            {segments[0]}
          </Link>
        ) : (
          segments[0]
        )}
        -
        <Link to={route.adminFamilyPeople(familyId)} className="text-violet-600 transition-colors hover:text-violet-800">
          {segments[1]}
        </Link>
        -{segments[2]}
      </>
    );
  }

  // Fallback: render as plain text
  return <>{displayId}</>;
}
