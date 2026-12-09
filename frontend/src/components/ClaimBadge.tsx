import { Link } from "react-router-dom";
import { route } from "../lib/routes";

/** Gift vs cash — drives the commitment emoji and the "Gift"/"Cash" label prefix.
 * Any non-gift commitment counts as cash (the backend enum has only gifts/cash). */
export function commitmentKind(commitmentType: string): "Gift" | "Cash" {
  return commitmentType === "gifts" ? "Gift" : "Cash";
}

/**
 * CommitmentIcon — the 🎁/💰 commitment emoji with an accessible label.
 * Wrap it in a `Link` to make it a sponsorship link; the label then doubles
 * as the link's accessible name (name-from-content), so don't add a second
 * aria-label to the link or screen readers announce it twice.
 */
export function CommitmentIcon({ commitmentType, label }: { commitmentType: string; label?: string }) {
  const kind = commitmentKind(commitmentType);
  return (
    <span role="img" aria-label={label ?? `${kind}-sponsored`}>
      {kind === "Gift" ? "🎁" : "💰"}
    </span>
  );
}

export interface ClaimBadgeProps {
  status: string;
  commitmentType: string;
  donorName?: string;
  claimId?: number;
  /**
   * Render just the commitment emoji (🎁 gifts / 💰 cash) instead of the full
   * status text — for tight spots like the family card header. The emoji
   * carries an accessible label, and the styling still tracks status
   * (amber = cash sponsorship awaiting payment).
   */
  iconOnly?: boolean;
}

/**
 * ClaimBadge — pill showing a family's claim status and commitment type.
 * Links to the claim detail page when the claim row exists.
 */
export function ClaimBadge({ status, commitmentType, donorName, claimId, iconOnly = false }: ClaimBadgeProps) {
  const colorMap: Record<string, string> = {
    active: "bg-emerald-100 text-emerald-800 border-emerald-200",
    // Cash, unpaid, not expired (the claim is in the payment flow)
    pending: "bg-amber-100 text-amber-800 border-amber-200",
    fulfilled: "bg-gray-100 text-gray-600 border-gray-200",
  };
  const cls = colorMap[status] ?? "bg-blue-100 text-blue-800 border-blue-200";

  if (iconOnly) {
    const kind = commitmentKind(commitmentType);
    // "pending" only occurs for cash claims (see claim_status_for on the backend)
    const label = status === "pending" ? `${kind} sponsorship awaiting payment` : `${kind}-sponsored`;
    const icon = <CommitmentIcon commitmentType={commitmentType} label={label} />;
    const baseCls = `inline-flex items-center rounded-full border px-2 py-0.5 text-xs ${cls}`;
    if (claimId != null) {
      // No aria-label on the link: the CommitmentIcon's label is the link's
      // accessible name (name-from-content), so it's announced only once.
      return (
        <Link
          to={route.donorClaimDetail(claimId)}
          title={`${label} — view sponsorship`}
          className={`${baseCls} transition-colors hover:opacity-80`}
        >
          {icon}
        </Link>
      );
    }
    return <span className={baseCls}>{icon}</span>;
  }

  if (claimId != null) {
    return (
      <Link
        to={route.donorClaimDetail(claimId)}
        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${cls} cursor-pointer transition-colors hover:opacity-80`}
      >
        {status} — {commitmentType}
        {donorName && <span className="text-[11px] opacity-75">({donorName})</span>}
      </Link>
    );
  }

  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${cls}`}>
      {status} — {commitmentType}
      {donorName && <span className="text-[11px] opacity-75">({donorName})</span>}
    </span>
  );
}
