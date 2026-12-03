/** Column registry for list tables (drives visibility toggles + column order). */

export interface ColumnDef {
  key: string; // backend field name
  label: string; // display label for the toggle UI
  visible: boolean; // default visibility (true = currently shown)
}

export const COLUMNS: Record<string, ColumnDef[]> = {
  adminReferrers: [
    { key: "name", label: "Name", visible: true },
    { key: "family_limit", label: "Family Limit", visible: true },
    { key: "phone_number", label: "Phone", visible: false },
    { key: "pickup_window", label: "Pickup Window", visible: false },
    { key: "family_invite_code", label: "Invite Code", visible: false },
    { key: "approval_status", label: "Approval", visible: false },
    { key: "approved_by_admin_name", label: "Approved By", visible: false },
    { key: "approved_at", label: "Approved At", visible: false },
    { key: "created_at", label: "Created", visible: false },
  ],
  adminFamilies: [
    { key: "display_id", label: "ID", visible: true },
    { key: "family_name", label: "Family Name", visible: true },
    { key: "family_wish", label: "Family Wish", visible: true },
    { key: "bio", label: "Bio", visible: false },
    { key: "contact_name", label: "Contact", visible: true },
    { key: "referrer_id", label: "Referrer", visible: true },
    { key: "delivery", label: "Delivery", visible: false },
    { key: "claim", label: "Sponsorship", visible: false },
    { key: "cash_only", label: "Cash Only", visible: true },
    { key: "referrer_notes", label: "Referrer Notes", visible: true },
    { key: "phone_number", label: "Phone", visible: false },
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
  adminUsers: [
    { key: "email", label: "Email", visible: true },
    { key: "display_name", label: "Display Name", visible: true },
    { key: "role", label: "Role", visible: true },
    { key: "linked_to", label: "Linked To", visible: true },
    { key: "created_at", label: "Created", visible: true },
    { key: "referrer_id", label: "Referrer ID", visible: false },
    { key: "family_id", label: "Family ID", visible: false },
  ],
  // Owner chain grouped ahead of the wish's own attributes (defs order is the sheet
  // layout; the default-visible set keeps today's relative order).
  adminWishes: [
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
    { key: "family_verification_status", label: "Verification", visible: false },
    { key: "family_bio", label: "Bio", visible: false },
    { key: "family_referrer_notes", label: "Referrer Notes", visible: false },
    { key: "family_cash_only", label: "Cash Only", visible: false },
    // New column — hidden by default (the default-visible set is today's
    // table). True while the family has an active sponsorship (claim).
    { key: "family_sponsored", label: "Sponsored", visible: false },
    // The family's wish_approval_status, shown under the approval workflow names
    { key: "family_wish_approval_status", label: "Family Approval", visible: false },
    // Referrer fields
    { key: "referrer_name", label: "Referrer", visible: false },
    { key: "referrer_phone_number", label: "Referrer Phone", visible: false },
    { key: "referrer_pickup_window", label: "Pickup Window", visible: false },
    // Wish's own attributes
    { key: "type", label: "Type", visible: true },
    { key: "description", label: "Description", visible: true },
    { key: "size", label: "Size", visible: true },
    // Hidden by default — color is usually already in the description,
    // and with it visible the default column set overflows even the wide
    // table width.
    { key: "color", label: "Color", visible: false },
    { key: "assigned_to", label: "Assigned To", visible: true },
    { key: "purchased_at", label: "Purchased", visible: true },
    // New column — hidden by default (the default-visible set is today's
    // table). Admin-only "cleared to shop" marker on the wish.
    { key: "shoppable", label: "Shoppable", visible: false },
    // New column — hidden by default (the default-visible set is today's table).
    { key: "printed_at", label: "Printed", visible: false },
    { key: "created_at", label: "Created", visible: false },
    { key: "purchased_where", label: "Purchased Where", visible: false },
    { key: "received_at", label: "Received At", visible: false },
    { key: "purchaser_note", label: "Purchaser Note", visible: false },
  ],
  // Assigned-gifts pages — the family column key differs per page (admin:
  // family_name, purchaser: family_display_id), so each page gets its own
  // entry rather than sharing adminWishes. Same column set and grouping as
  // adminWishes except family_verification_status and family_sponsored
  // (not useful in the assigned context); the purchaser registry
  // additionally drops family PII, referrer identity/notes, and assigned_to
  // (always the purchaser).
  // New columns default hidden — the default-visible set is today's table.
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
    // Hidden by default — the default column set already fills the wide
    // table, so the least essential column (which admin created it) stays
    // available in the gear menu.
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
    // and with a thanked row's long timestamp the default set overflows
    // even the wide table.
    { key: "latest_activity", label: "Latest Activity", visible: false },
    { key: "thanked", label: "Thanked", visible: true },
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
    { key: "donor_email", label: "Donor", visible: true },
    { key: "family", label: "Family", visible: true },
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
  // Admin sponsorships — the Family column also shows the display ID under
  // the name, and Commitment also shows the paid date, and the sponsorship
  // status is derived from the payment/fulfillment timestamps
  // ("sponsorship_status" avoids colliding with adminSentEmails' "status").
  family: ["family", "family_name"],
  commitment: ["commitment_type", "paid_at"],
  sponsorship_status: ["payment_status", "deleted_at", "fulfilled_at"],
  // Admin thank-you — the summary cells each combine their side's fields
  // (count + names/total + latest date), and the thanked cell shows the
  // mark's timestamp + actor.
  sponsorships: ["claim_count", "claim_family_names", "latest_fulfilled_at"],
  general_donations: ["general_payment_count", "general_total_cents", "latest_donation_at"],
  latest_activity: ["latest_activity_at"],
  thanked: ["thanked_at", "thanked_by_name"],
};
