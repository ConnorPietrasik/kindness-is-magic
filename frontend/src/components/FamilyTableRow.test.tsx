import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FamilyDetail } from "../types";
import { FamilyTableRow, type FamilyTableRowProps } from "./FamilyTableRow";

const ALL_COLUMNS = [
  "display_id",
  "family_name",
  "family_wish",
  "bio",
  "contact_name",
  "referrer_id",
  "delivery",
  "delivery_method",
  "claim",
  "cash_only",
  "referrer_notes",
  "phone_number",
  "address",
  "person_count",
  "verification_status",
  "wish_approval_status",
  "wish_review_requested_at",
  "wish_rejection_reason",
];

function makeFamily(overrides: Partial<FamilyDetail> = {}): FamilyDetail {
  return {
    id: 1,
    referrer_id: 1,
    referrer_name: "Hope Referrer",
    delivery_user_id: null,
    delivery_user_name: null,
    display_id: "1-1",
    family_name: "The Johnsons",
    bio: null,
    address: "123 Main St",
    phone_number: "5551234567",
    family_wish: "A new bed",
    contact_name: "Jane Johnson",
    deleted_at: null,
    person_count: 3,
    verification_status: "verified",
    wish_approval_status: "entering_wishes",
    wish_review_requested_at: null,
    wish_rejection_reason: null,
    cash_only: false,
    referrer_notes: null,
    contact_email: null,
    claim_status: null,
    claim_commitment_type: null,
    claim_donor_name: null,
    claim_id: null,
    ...overrides,
  };
}

function renderRow(props: Partial<FamilyTableRowProps> = {}) {
  const callbacks = {
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onRestore: vi.fn(),
    onResetLock: vi.fn(),
    onFullyApprove: vi.fn(),
    onViewPackingSlip: vi.fn(),
    onViewDeliverySlip: vi.fn(),
  };
  const utils = render(
    <MemoryRouter>
      <table>
        <tbody>
          <tr>
            <FamilyTableRow
              family={makeFamily()}
              visibleColumns={ALL_COLUMNS}
              isDeletedView={false}
              isEditing={false}
              isDeleting={false}
              isRestoring={false}
              isLockActionPending={false}
              {...callbacks}
              {...props}
            />
          </tr>
        </tbody>
      </table>
    </MemoryRouter>
  );
  return { callbacks, user: userEvent.setup(), ...utils };
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "More actions" }));
  return screen.getByRole("menu");
}

describe("FamilyTableRow", () => {
  afterEach(() => cleanup());

  it("renders the visible columns", () => {
    renderRow();

    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    expect(screen.getByText("A new bed")).toBeInTheDocument();
    expect(screen.getByText("Jane Johnson")).toBeInTheDocument();
    expect(screen.getByText("123 Main St")).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("omits hidden columns", () => {
    renderRow({ visibleColumns: ["display_id", "family_name", "contact_name"] });

    expect(screen.getByText("The Johnsons")).toBeInTheDocument();
    expect(screen.queryByText("A new bed")).not.toBeInTheDocument();
    expect(screen.queryByText("3")).not.toBeInTheDocument();
  });

  it("shows Manage and Edit for an active family", () => {
    renderRow();

    expect(screen.getByRole("link", { name: "Manage" })).toHaveAttribute("href", "/admin/families/1/people");
    expect(screen.getByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("appends ?from=referrer to Manage when fromReferrer is set", () => {
    renderRow({ fromReferrer: true });

    expect(screen.getByRole("link", { name: "Manage" })).toHaveAttribute("href", "/admin/families/1/people?from=referrer");
  });

  it("family-locked row: Fully approve shown, Unapprove hidden, no packing slip by default", async () => {
    const { user } = renderRow();

    const menu = await openMenu(user);
    expect(within(menu).getByRole("menuitem", { name: "Fully approve" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Unapprove" })).not.toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "View packing slip" })).not.toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "View delivery slip" })).not.toBeInTheDocument();
  });

  it("admin-locked row: Unapprove shown, Fully approve hidden, wish-list link present", async () => {
    const { user } = renderRow({ family: makeFamily({ wish_approval_status: "fully_approved" }) });

    expect(screen.getByRole("link", { name: "View wish list" })).toBeInTheDocument();

    const menu = await openMenu(user);
    expect(within(menu).getByRole("menuitem", { name: "Unapprove" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Fully approve" })).not.toBeInTheDocument();
  });

  it("shows View packing slip and calls the callback when enabled", async () => {
    const { user, callbacks } = renderRow({ showPackingSlipAction: true });

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "View packing slip" }));

    expect(callbacks.onViewPackingSlip).toHaveBeenCalledWith(1);
  });

  it("shows View delivery slip and calls the callback when enabled", async () => {
    const { user, callbacks } = renderRow({ showDeliverySlipAction: true });

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "View delivery slip" }));

    expect(callbacks.onViewDeliverySlip).toHaveBeenCalledWith(1);
  });

  it("shows Mark handed off and calls the callback when enabled", async () => {
    const onHandedOff = vi.fn();
    const { user } = renderRow({ showHandedOffAction: true, onHandedOff });

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "Mark handed off" }));

    expect(onHandedOff).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));
  });

  it("labels the handed-off action Change when already handed off", async () => {
    const { user } = renderRow({
      family: makeFamily({ handed_off_at: "2026-12-15T14:30:00Z" }),
      showHandedOffAction: true,
      onHandedOff: vi.fn(),
    });
    const menu = await openMenu(user);
    expect(within(menu).getByRole("menuitem", { name: "Change handed-off time" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Mark handed off" })).not.toBeInTheDocument();
  });

  it("hides the handed-off action by default", async () => {
    const { user } = renderRow();
    const menu = await openMenu(user);
    expect(within(menu).queryByRole("menuitem", { name: /handed off/ })).not.toBeInTheDocument();
  });

  it("shows Send email and calls the callback when onSendEmail is provided", async () => {
    const onSendEmail = vi.fn();
    const { user } = renderRow({ onSendEmail });

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "Send email" }));

    expect(onSendEmail).toHaveBeenCalledWith(1);
  });

  it("hides Send email when onSendEmail is not provided", async () => {
    const { user } = renderRow();

    const menu = await openMenu(user);
    expect(within(menu).queryByRole("menuitem", { name: "Send email" })).not.toBeInTheDocument();
  });

  it("menu callbacks fire for delete, unapprove, and fully approve", async () => {
    const { user, callbacks } = renderRow({ family: makeFamily({ wish_approval_status: "waiting_admin" }) });

    const menu = await openMenu(user);
    await user.click(within(menu).getByRole("menuitem", { name: "Fully approve" }));
    expect(callbacks.onFullyApprove).toHaveBeenCalledWith(1, "The Johnsons");

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const menu2 = screen.getByRole("menu");
    await user.click(within(menu2).getByRole("menuitem", { name: "Unapprove" }));
    expect(callbacks.onResetLock).toHaveBeenCalledWith(1, "The Johnsons");

    await user.click(screen.getByRole("button", { name: "More actions" }));
    const menu3 = screen.getByRole("menu");
    await user.click(within(menu3).getByRole("menuitem", { name: "Delete" }));
    expect(callbacks.onDelete).toHaveBeenCalledWith(1);
  });

  it("deleted view shows only Restore", () => {
    renderRow({ family: makeFamily({ deleted_at: "2025-02-02T00:00:00Z" }), isDeletedView: true });

    expect(screen.getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Manage" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More actions" })).not.toBeInTheDocument();
  });

  it("links the claim badge to the claim detail when claimed", () => {
    renderRow({
      family: makeFamily({
        claim_status: "active",
        claim_commitment_type: "full",
        claim_donor_name: "Donor Dan",
        claim_id: 5,
      }),
    });

    const link = screen.getByRole("link", { name: /active — full/ });
    expect(link).toHaveAttribute("href", "/donor/claims/5");
    expect(link).toHaveTextContent("(Donor Dan)");
  });

  it("shows an em dash in the claim cell when unclaimed", () => {
    renderRow({ visibleColumns: ["claim"] });

    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows the bio text (with a full-text title) when present", () => {
    renderRow({
      family: makeFamily({ bio: "Loving grandparents with a big backyard" }),
      visibleColumns: ["bio"],
    });

    const bio = screen.getByText("Loving grandparents with a big backyard");
    expect(bio).toBeInTheDocument();
    expect(bio).toHaveAttribute("title", "Loving grandparents with a big backyard");
  });

  it("shows an em dash in the address cell when there is no address", () => {
    renderRow({ family: makeFamily({ address: "" }), visibleColumns: ["address"] });

    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows an em dash in the bio cell when there is no bio", () => {
    renderRow({ visibleColumns: ["bio"] });

    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows a checkmark in the cash-only cell when set", () => {
    renderRow({ family: makeFamily({ cash_only: true }), visibleColumns: ["cash_only"] });

    const check = screen.getByText("✅");
    expect(check).toBeInTheDocument();
    expect(check).toHaveAttribute("title", "Cash only");
    expect(check).toHaveAttribute("aria-label", "Cash only");
  });

  it("shows an em dash in the cash-only cell when not set", () => {
    renderRow({ visibleColumns: ["cash_only"] });

    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows the referrer note text (with a full-text title) when present", () => {
    renderRow({
      family: makeFamily({ referrer_notes: "Extra attention needed" }),
      visibleColumns: ["referrer_notes"],
    });

    const note = screen.getByText("Extra attention needed");
    expect(note).toBeInTheDocument();
    expect(note).toHaveAttribute("title", "Extra attention needed");
  });

  it("shows an em dash in the referrer notes cell when there is no note", () => {
    renderRow({ visibleColumns: ["referrer_notes"] });

    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows the delivery method text when present", () => {
    renderRow({
      family: makeFamily({ delivery_method: "other" }),
      visibleColumns: ["delivery_method"],
    });

    expect(screen.getByText("Other")).toBeInTheDocument();
  });

  it("shows an em dash in the delivery method cell when there is none", () => {
    renderRow({ visibleColumns: ["delivery_method"] });

    expect(screen.getByText("—")).toBeInTheDocument();
  });

  it("shows the delivery date and time when set", () => {
    renderRow({
      family: makeFamily({ delivery_date: "2026-12-15", delivery_time: "morning" }),
      visibleColumns: ["delivery_date", "delivery_time"],
    });

    expect(screen.getByText(/Dec 15, 2026/)).toBeInTheDocument();
    expect(screen.getByText("Morning")).toBeInTheDocument();
  });

  it("shows em dashes in the delivery cells when the schedule is unset", () => {
    renderRow({ visibleColumns: ["delivery_date", "delivery_time"] });

    expect(screen.getAllByText("—")).toHaveLength(2);
  });

  it("shows the handed-off datetime when set, an em dash when not", () => {
    renderRow({
      family: makeFamily({ handed_off_at: "2026-12-15T14:30:00Z" }),
      visibleColumns: ["handed_off_at"],
    });
    expect(screen.getByText(/Dec 15, 2026/)).toBeInTheDocument();
  });

  it("falls back to the referrer map when referrer_name is missing", () => {
    renderRow({
      family: makeFamily({ referrer_name: null }),
      referrerMap: { 1: "Map Referrer" },
    });

    const link = screen.getByRole("link", { name: "Map Referrer" });
    expect(link).toHaveAttribute("href", "/admin/referrers/1/families");
  });

  it("falls back to the referrer id when there is no map", () => {
    renderRow({
      family: makeFamily({ referrer_name: null }),
      visibleColumns: ["display_id", "family_name", "referrer_id"],
    });

    const link = screen.getByRole("link", { name: "ID 1" });
    expect(link).toHaveAttribute("href", "/admin/referrers/1/families");
  });
});
