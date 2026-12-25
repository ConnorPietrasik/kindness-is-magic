/** Column registry for list tables (drives visibility toggles + column order). */

export interface ColumnDef {
  key: string; // backend field name
  label: string; // display label for the toggle UI
  visible: boolean; // default visibility (true = currently shown)
}

/**
 * Default column widths (px), keyed by column key so a field has the same width
 * wherever it appears. Keys not listed fall back to `DEFAULT_COLUMN_WIDTH`
 * (see `useColumnWidths`).
 */
export const DEFAULT_COLUMN_WIDTHS: Record<string, number> = {
  // Presentational ids and codes ("3-2-1A")
  display_id: 84,
  code: 128,
  family_invite_code: 128,
  referrer_id: 110,
  family_id: 110,
  // Short numeric
  age: 72,
  person_age: 80,
  person_count: 96,
  // Raw database key — sized for the wrapping header label
  id: 128,
  family_limit: 96,
  amount_cents: 110,
  currency: 96,
  // Flags / badges
  cash_only: 96,
  family_cash_only: 104,
  family_sponsored: 104,
  matched: 96,
  redeemed: 160,
  role: 112,
  person_role: 112,
  type: 100,
  verification_status: 128,
  family_verification_status: 136,
  approval_status: 190,
  referrer_approval_status: 136,
  wish_approval_status: 148,
  family_wish_approval_status: 156,
  status: 140,
  sponsorship_status: 140,
  source: 124,
  kind: 160,
  // Wide enough for the header's "Filter…" input at the default text size
  size: 96,
  color: 96,
  // Names and contact
  name: 160,
  given_name: 130,
  display_name: 140,
  contact_name: 150,
  family_contact_name: 150,
  family_name: 150,
  person_given_name: 120,
  buyer_name: 160,
  referrer_name: 160,
  sender_name: 140,
  approved_by_admin_name: 140,
  created_by_admin_name: 120,
  family_display_id: 100,
  linked_to: 110,
  delivery: 150,
  delivery_method: 140,
  delivery_date: 120,
  delivery_time: 110,
  handed_off_at: 150,
  claim: 190,
  assigned_to: 148,
  recipient_email: 200,
  locked_email: 170,
  email: 190,
  donor_email: 200,
  donor_name: 160,
  buyer_email: 200,
  phone_number: 132,
  address: 200,
  family_phone_number: 132,
  referrer_phone_number: 132,
  // Dates
  created_at: 150,
  sent_at: 150,
  scheduled_for: 150,
  unsubscribed_at: 150,
  wish_review_requested_at: 150,
  expires_at: 160,
  approved_at: 120,
  pickup_window: 120,
  referrer_pickup_window: 120,
  received_at: 112,
  purchased_at: 170,
  printed_at: 170,
  latest_activity: 150,
  thanked: 200,
  // Free text
  description: 230,
  family_wish: 220,
  bio: 220,
  family_bio: 220,
  note: 180,
  person_note: 180,
  purchaser_note: 180,
  referrer_notes: 200,
  family_referrer_notes: 200,
  wish_rejection_reason: 200,
  family_address: 200,
  purchased_where: 160,
  subject: 230,
  receipt_url: 100,
  // Wish sub-columns (donor wish tables) — the composite `wishes` cell splits
  // its width evenly across the two
  practical_wish: 150,
  fun_wish: 150,
  // Composite summary cells
  wishes: 300,
  sponsorships: 200,
  general_donations: 180,
  roles: 160,
  state_groups: 160,
  progress: 140,
  commitment: 190,
  family: 170,
};

export const COLUMNS: Record<string, ColumnDef[]> = {
  adminReferrers: [
    { key: "name", label: "Name", visible: true },
    { key: "family_limit", label: "Family Limit", visible: true },
    { key: "phone_number", label: "Phone", visible: false },
    { key: "pickup_window", label: "Pickup Window", visible: false },
    { key: "family_invite_code", label: "Invite Code", visible: false },
    // Visible by default — the page's core workflow is the approval queue,
    // and the cell carries the Approve/Reject buttons on pending rows
    { key: "approval_status", label: "Approval", visible: true },
    { key: "approved_by_admin_name", label: "Approved By", visible: false },
    { key: "approved_at", label: "Approved At", visible: false },
    { key: "created_at", label: "Created", visible: true },
  ],
  adminFamilies: [
    { key: "display_id", label: "ID", visible: true },
    { key: "family_name", label: "Family Name", visible: true },
    { key: "family_wish", label: "Family Wish", visible: true },
    { key: "bio", label: "Bio", visible: false },
    { key: "contact_name", label: "Contact", visible: true },
    { key: "referrer_id", label: "Referrer", visible: true },
    { key: "delivery", label: "Delivery Person", visible: false },
    { key: "delivery_method", label: "Delivery Method", visible: false },
    { key: "delivery_date", label: "Delivery Date", visible: false },
    { key: "delivery_time", label: "Delivery Time", visible: false },
    { key: "handed_off_at", label: "Handed Off", visible: false },
    { key: "claim", label: "Sponsorship", visible: false },
    { key: "cash_only", label: "Cash Only", visible: true },
    { key: "referrer_notes", label: "Referrer Notes", visible: true },
    { key: "phone_number", label: "Phone", visible: false },
    { key: "address", label: "Address", visible: false },
    { key: "person_count", label: "Person Count", visible: false },
    { key: "verification_status", label: "Verification", visible: false },
    { key: "wish_approval_status", label: "Wish Approval", visible: false },
    { key: "wish_review_requested_at", label: "Review Requested", visible: false },
    { key: "wish_rejection_reason", label: "Rejection Reason", visible: false },
  ],
  // Same family columns as adminFamilies, but a separately persisted view
  adminReferrerFamilies: [
    { key: "display_id", label: "ID", visible: true },
    { key: "family_name", label: "Family Name", visible: true },
    { key: "family_wish", label: "Family Wish", visible: true },
    { key: "bio", label: "Bio", visible: false },
    { key: "contact_name", label: "Contact", visible: true },
    { key: "referrer_id", label: "Referrer", visible: true },
    { key: "delivery", label: "Delivery Person", visible: false },
    { key: "delivery_method", label: "Delivery Method", visible: false },
    { key: "delivery_date", label: "Delivery Date", visible: false },
    { key: "delivery_time", label: "Delivery Time", visible: false },
    { key: "handed_off_at", label: "Handed Off", visible: false },
    { key: "claim", label: "Sponsorship", visible: false },
    { key: "cash_only", label: "Cash Only", visible: true },
    { key: "referrer_notes", label: "Referrer Notes", visible: true },
    { key: "phone_number", label: "Phone", visible: false },
    { key: "address", label: "Address", visible: false },
    { key: "person_count", label: "Person Count", visible: false },
    { key: "verification_status", label: "Verification", visible: false },
    { key: "wish_approval_status", label: "Wish Approval", visible: false },
    { key: "wish_review_requested_at", label: "Review Requested", visible: false },
    { key: "wish_rejection_reason", label: "Rejection Reason", visible: false },
  ],
  adminPeople: [
    { key: "display_id", label: "ID", visible: true },
    { key: "given_name", label: "Name", visible: true },
    { key: "age", label: "Age", visible: true },
    { key: "wishes", label: "Wishes", visible: true },
    { key: "family_id", label: "Family", visible: true },
    { key: "role", label: "Role", visible: false },
    { key: "note", label: "Note", visible: false },
    { key: "created_at", label: "Created", visible: false },
  ],
  // Same person columns as adminPeople minus Family (the page is about one family)
  adminFamilyPeople: [
    { key: "display_id", label: "ID", visible: true },
    { key: "given_name", label: "Name", visible: true },
    { key: "age", label: "Age", visible: true },
    { key: "wishes", label: "Wishes", visible: true },
    { key: "role", label: "Role", visible: false },
    { key: "note", label: "Note", visible: false },
    { key: "created_at", label: "Created", visible: false },
  ],
  adminUsers: [
    { key: "email", label: "Email", visible: true },
    { key: "display_name", label: "Display Name", visible: true },
    { key: "role", label: "Role", visible: true },
    { key: "linked_to", label: "Linked To", visible: true },
    { key: "created_at", label: "Created", visible: true },
    { key: "referrer_id", label: "Referrer ID", visible: false },
    { key: "family_id", label: "Family ID", visible: false },
  ],
  adminWishes: [
    { key: "display_id", label: "ID", visible: true },
    // Hidden by default, but already in every list request for mutations — toggling only changes layout
    { key: "id", label: "Raw Database ID", visible: false },
    // Person (owner) fields
    { key: "person_given_name", label: "Person", visible: true },
    { key: "person_role", label: "Role", visible: false },
    { key: "person_age", label: "Age", visible: false },
    { key: "person_note", label: "Person Note", visible: false },
    // Family fields
    { key: "family_name", label: "Family", visible: true },
    { key: "family_contact_name", label: "Contact", visible: false },
    { key: "family_phone_number", label: "Phone", visible: false },
    { key: "family_address", label: "Address", visible: false },
    { key: "family_verification_status", label: "Verification", visible: false },
    { key: "family_bio", label: "Bio", visible: false },
    { key: "family_referrer_notes", label: "Referrer Notes", visible: false },
    { key: "family_cash_only", label: "Cash Only", visible: false },
    // The family's active sponsorship: a linked gift 🎁 / cash 💰 emoji
    { key: "family_sponsored", label: "Sponsored", visible: false },
    { key: "family_wish_approval_status", label: "Family Approval", visible: false },
    // Referrer fields
    { key: "referrer_name", label: "Referrer", visible: false },
    { key: "referrer_phone_number", label: "Referrer Phone", visible: false },
    { key: "referrer_pickup_window", label: "Pickup Window", visible: false },
    // Wish's own attributes
    { key: "type", label: "Type", visible: true },
    { key: "description", label: "Description", visible: true },
    { key: "size", label: "Size", visible: true },
    // Hidden by default — the color is usually already in the description
    { key: "color", label: "Color", visible: false },
    { key: "assigned_to", label: "Assigned To", visible: true },
    { key: "purchased_at", label: "Purchased", visible: true },
    { key: "printed_at", label: "Printed", visible: false },
    { key: "created_at", label: "Created", visible: false },
    { key: "purchased_where", label: "Purchased Where", visible: false },
    { key: "received_at", label: "Received At", visible: false },
    { key: "purchaser_note", label: "Purchaser Note", visible: false },
  ],
  // Assigned-gifts pages: same set as adminWishes minus verification,
  // sponsored, and the raw id; the purchaser registry additionally drops
  // family PII, referrer identity/notes, and assigned_to.
  adminAssignedGifts: [
    { key: "display_id", label: "ID", visible: true },
    // Person (owner) fields
    { key: "person_given_name", label: "Person", visible: true },
    { key: "person_role", label: "Role", visible: false },
    { key: "person_age", label: "Age", visible: false },
    { key: "person_note", label: "Person Note", visible: false },
    // Family fields
    { key: "family_name", label: "Family", visible: true },
    { key: "family_contact_name", label: "Contact", visible: false },
    { key: "family_phone_number", label: "Phone", visible: false },
    { key: "family_address", label: "Address", visible: false },
    { key: "family_bio", label: "Bio", visible: false },
    { key: "family_referrer_notes", label: "Referrer Notes", visible: false },
    { key: "family_cash_only", label: "Cash Only", visible: false },
    { key: "family_wish_approval_status", label: "Family Approval", visible: false },
    // Referrer fields
    { key: "referrer_name", label: "Referrer", visible: false },
    { key: "referrer_phone_number", label: "Referrer Phone", visible: false },
    { key: "referrer_pickup_window", label: "Pickup Window", visible: false },
    // Wish's own attributes
    { key: "type", label: "Type", visible: true },
    { key: "description", label: "Description", visible: true },
    { key: "size", label: "Size", visible: true },
    { key: "color", label: "Color", visible: true },
    // Always the current admin on this page — available, not shown
    { key: "assigned_to", label: "Assigned To", visible: false },
    { key: "purchased_at", label: "Purchased", visible: true },
    { key: "printed_at", label: "Printed", visible: false },
    { key: "created_at", label: "Created", visible: false },
    { key: "purchased_where", label: "Purchased Where", visible: false },
    { key: "received_at", label: "Received At", visible: false },
    { key: "purchaser_note", label: "Purchaser Note", visible: false },
  ],
  purchaserAssignedGifts: [
    { key: "display_id", label: "ID", visible: true },
    // Person (owner) fields
    { key: "person_given_name", label: "Person", visible: true },
    { key: "person_role", label: "Role", visible: false },
    { key: "person_age", label: "Age", visible: false },
    { key: "person_note", label: "Person Note", visible: false },
    // Family fields — no PII; the family is identified by display ID only
    { key: "family_display_id", label: "Family", visible: false },
    { key: "family_bio", label: "Bio", visible: false },
    { key: "family_cash_only", label: "Cash Only", visible: false },
    // Rendered from the purchaser response's wish_approval_status field
    { key: "family_wish_approval_status", label: "Family Approval", visible: false },
    { key: "referrer_pickup_window", label: "Pickup Window", visible: false },
    // Wish's own attributes
    { key: "type", label: "Type", visible: true },
    { key: "description", label: "Description", visible: true },
    { key: "size", label: "Size", visible: true },
    { key: "color", label: "Color", visible: true },
    { key: "purchased_at", label: "Purchased", visible: true },
    { key: "printed_at", label: "Printed", visible: false },
    { key: "created_at", label: "Created", visible: false },
    { key: "purchased_where", label: "Purchased Where", visible: false },
    { key: "received_at", label: "Received At", visible: false },
    { key: "purchaser_note", label: "Purchaser Note", visible: false },
  ],
  adminInvites: [
    { key: "code", label: "Code", visible: true },
    { key: "family_limit", label: "Family Limit", visible: true },
    { key: "locked_email", label: "Locked Email", visible: true },
    // Hidden by default — the least essential of the eight (which admin
    // created it), so it stays available in the Table settings menu.
    { key: "created_by_admin_name", label: "Created By", visible: false },
    { key: "created_at", label: "Created", visible: true },
    { key: "expires_at", label: "Expires", visible: true },
    { key: "redeemed", label: "Redeemed", visible: true },
    { key: "referrer_approval_status", label: "Status", visible: true },
  ],
  adminSentEmails: [
    { key: "recipient_email", label: "Recipient", visible: true },
    { key: "subject", label: "Subject", visible: false },
    { key: "kind", label: "Kind", visible: true },
    { key: "status", label: "Status", visible: true },
    { key: "sender_name", label: "Sender", visible: true },
    { key: "sent_at", label: "Sent", visible: true },
  ],
  adminReceivedEmails: [
    { key: "from_email", label: "From", visible: true },
    { key: "subject", label: "Subject", visible: true },
    { key: "received_at", label: "Received", visible: true },
    // Hidden by default — status detail most rows don't need; both are
    // always present in the payload (the list's always_include) so the
    // toggle just decides whether the columns render.
    { key: "read_at", label: "Read", visible: false },
    { key: "replied_at", label: "Replied", visible: false },
  ],
  adminEmailUnsubscribes: [
    { key: "email", label: "Email", visible: true },
    { key: "unsubscribed_at", label: "Unsubscribed", visible: true },
  ],
  adminThankYou: [
    { key: "email", label: "Donor", visible: true },
    { key: "display_name", label: "Name", visible: true },
    { key: "source", label: "Source", visible: true },
    { key: "sponsorships", label: "Sponsorships", visible: true },
    { key: "general_donations", label: "General Donations", visible: true },
    // Hidden by default — this is just the later of the two dates the
    // adjacent summary columns already show ("Fulfilled …" / "Newest …"),
    // a redundant third copy.
    { key: "latest_activity", label: "Latest Activity", visible: false },
    { key: "thanked", label: "Thanked", visible: true },
  ],
  adminFamilyThanks: [
    { key: "display_id", label: "ID", visible: true },
    { key: "family_name", label: "Family", visible: true },
    { key: "sponsor", label: "Sponsor", visible: true },
    { key: "material", label: "Shared", visible: true },
    { key: "forwarded", label: "Forwarded", visible: true },
  ],
  adminEmailCampaigns: [
    { key: "subject", label: "Subject", visible: true },
    { key: "roles", label: "Roles", visible: true },
    { key: "state_groups", label: "State groups", visible: true },
    { key: "progress", label: "Progress", visible: true },
    { key: "status", label: "Status", visible: true },
    { key: "scheduled_for", label: "Scheduled", visible: true },
    { key: "created_at", label: "Created", visible: true },
  ],
  adminZeffyPayments: [
    { key: "created_at", label: "Date", visible: true },
    { key: "buyer_name", label: "Buyer", visible: true },
    { key: "buyer_email", label: "Email", visible: true },
    { key: "amount_cents", label: "Amount", visible: true },
    { key: "currency", label: "Currency", visible: true },
    { key: "receipt_url", label: "Receipt", visible: false },
    { key: "matched", label: "Matched", visible: true },
  ],
  adminSponsorships: [
    { key: "donor_name", label: "Donor", visible: true },
    // Hidden by default — the display name is the primary identifier; the
    // email is one toggle away in Table settings when an operator needs it.
    { key: "donor_email", label: "Email", visible: false },
    { key: "family_id", label: "Family ID", visible: true },
    { key: "family_name", label: "Family Name", visible: true },
    { key: "commitment", label: "Commitment", visible: true },
    { key: "sponsorship_status", label: "Status", visible: true },
  ],
  // Donor tables — order only (no visibility toggle on these pages).
  donorClaims: [
    { key: "family", label: "Family", visible: true },
    { key: "status", label: "Status", visible: true },
    { key: "commitment", label: "Commitment", visible: true },
    { key: "created", label: "Created", visible: true },
  ],
  donorClaimWishes: [
    { key: "name", label: "Name", visible: true },
    { key: "age", label: "Age", visible: true },
    // The two wish columns move as a unit (adult rows span both with one cell).
    { key: "practical_wish", label: "Practical Wish", visible: true },
    { key: "fun_wish", label: "Fun Wish", visible: true },
  ],
};

/** Column key → backend field names (for aliases that need multiple fields). */
export const COLUMN_FIELD_MAP: Record<string, string[]> = {
  // linked_to also needs the IDs (for the link route) even when the
  // Referrer ID / Family ID columns are hidden
  linked_to: ["referrer_id", "family_id", "referrer_name", "family_name"],
  referrer_id: ["referrer_id", "referrer_name"],
  delivery: ["delivery_user_id", "delivery_user_name"],
  claim: ["claim_status", "claim_commitment_type", "claim_donor_name", "claim_id"],
  assigned_to: ["assigned_to_id", "assigned_to_name"],
  redeemed: ["redeemed", "redeemed_by_referrer_name"],
  status: ["status", "failure_reason"],
  // Admin sponsorships — the Donor column also needs the donor's display
  // name (the column key names the display concept, not the field),
  // Commitment also shows the paid date, and the sponsorship status is
  // derived from the payment/fulfillment timestamps ("sponsorship_status"
  // avoids colliding with adminSentEmails' "status"). The Family ID
  // column reads the nested `family` object, mapped in
  // useColumnVisibility (this map is global, so a `family_id` entry here
  // would break resources whose `family_id` is a real backend field).
  donor_name: ["donor_display_name"],
  commitment: ["commitment_type", "paid_at"],
  sponsorship_status: ["payment_status", "deleted_at", "fulfilled_at"],
  // Admin thank-you — the summary cells each combine their side's fields
  // (count + names/total + latest date), and the thanked cell shows the
  // mark's timestamp + actor.
  sponsorships: ["claim_count", "claim_family_names", "latest_fulfilled_at"],
  general_donations: ["general_payment_count", "general_total_cents", "latest_donation_at"],
  latest_activity: ["latest_activity_at"],
  thanked: ["thanked_at", "thanked_by_name"],
  // Admin family thank-yous — the Shared cell counts the photos and flags the
  // note (with the newest upload's date), and the Forwarded cell shows the mark
  // or the derived "owes a forward" state.
  material: ["photos", "note", "latest_material_at"],
  forwarded: ["forwarded_at", "pending"],
};

/** Renamed/split column keys: legacy stored key → replacement keys (in place). */
export const LEGACY_COLUMN_ALIASES: Record<string, Record<string, string[]>> = {
  // The admin Sponsorships "Family" column split into ID + Name.
  adminSponsorships: { family: ["family_id", "family_name"] },
};

/** Expand legacy stored column keys to their replacements, preserving position and order. */
export function expandLegacyColumns(resourceKey: string, keys: string[]): string[] {
  const aliases = LEGACY_COLUMN_ALIASES[resourceKey];
  if (!aliases) return keys;
  const expanded: string[] = [];
  for (const key of keys) {
    for (const k of aliases[key] ?? [key]) {
      if (!expanded.includes(k)) expanded.push(k);
    }
  }
  return expanded;
}
