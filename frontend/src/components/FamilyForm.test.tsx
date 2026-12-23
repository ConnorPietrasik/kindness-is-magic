import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FamilyDetail } from "../types";
import { FamilyForm } from "./FamilyForm";

const mockFamilyDetail: FamilyDetail = {
  id: 1,
  referrer_id: 2,
  referrer_name: "Jane Smith",
  delivery_user_id: null,
  delivery_user_name: null,
  display_id: "2-1",
  family_name: "The Smiths",
  bio: null,
  address: "123 Main St",
  phone_number: "555-123-4567",
  family_wish: "A warm blanket",
  contact_name: "Mom Smith",
  deleted_at: null,
  person_count: 3,
  verification_status: "verified",
  wish_approval_status: "entering_wishes",
  wish_review_requested_at: null,
  wish_rejection_reason: null,
  referrer_notes: "Called twice, prefers email",
  delivery_method: "pickup",
  contact_email: null,
  claim_status: null,
  claim_commitment_type: null,
  claim_donor_name: null,
  claim_id: null,
};

const referrerMap: Record<number, string> = {
  1: "John Doe",
  2: "Jane Smith",
  3: "Bob Wilson",
};

// FamilyForm renders a router Link (wish list guide), so wrap every render in a router.
const wrap = (node: React.ReactElement) => <MemoryRouter>{node}</MemoryRouter>;

describe("FamilyForm", () => {
  afterEach(() => {
    cleanup();
  });

  const defaultProps = {
    title: "Test Form",
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
    referrerMap,
    referrerOptionsLoading: false,
  };

  /* ── Referrer selector on edit ──────────────────────────── */

  it("shows referrer dropdown on create mode", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Add Family" isEdit={false} initial={{}} />));

    expect(screen.getByLabelText("Referrer")).toBeInTheDocument();
    expect(screen.getByText("Select referrer…")).toBeInTheDocument();
  });

  it("shows referrer dropdown on edit mode with current referrer selected", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));

    const select = screen.getByLabelText("Referrer") as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(select.value).toBe("2"); // Jane Smith (ID 2) is the current referrer
  });

  it("keeps user input when the same family refetches (new initial object identity)", async () => {
    const user = userEvent.setup();
    const { rerender } = render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));
    await user.type(screen.getByLabelText("Family Name"), " X");

    // A background refetch delivers a new object for the same family id
    rerender(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={{ ...mockFamilyDetail }} />));

    expect(screen.getByLabelText("Family Name")).toHaveValue("The Smiths X");
  });

  it("repopulates the form when the edited family changes", async () => {
    const { rerender } = render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));

    rerender(
      wrap(
        <FamilyForm
          {...defaultProps}
          title="Edit Family"
          isEdit={true}
          initial={{ ...mockFamilyDetail, id: 99, family_name: "The Others" }}
        />
      )
    );

    expect(screen.getByLabelText("Family Name")).toHaveValue("The Others");
  });

  it("includes referrer_id in submit payload when changed on edit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} onSubmit={onSubmit} />));

    const select = screen.getByLabelText("Referrer") as HTMLSelectElement;
    await user.selectOptions(select, "3");

    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ referrer_id: 3 }));
  });

  it("shows 'Unassign referrer' option on edit mode", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));

    expect(screen.getByText("Unassign referrer")).toBeInTheDocument();
  });

  it("selects 'Unassign referrer' when referrer_id is null", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={{ ...mockFamilyDetail, referrer_id: null }} />));

    const select = screen.getByLabelText("Referrer") as HTMLSelectElement;
    expect(select.value).toBe("0");
  });

  it("sends referrer_id=0 when unassigning referrer", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} onSubmit={onSubmit} />));

    const select = screen.getByLabelText("Referrer") as HTMLSelectElement;
    await user.selectOptions(select, "0");

    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ referrer_id: 0 }));
  });

  it("does not show 'Select referrer…' placeholder on edit", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));

    expect(screen.queryByText("Select referrer…")).not.toBeInTheDocument();
  });

  /* ── Form submission basics ─────────────────────────────── */

  it("calls onSubmit with form data on create", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(wrap(<FamilyForm {...defaultProps} title="Add Family" isEdit={false} initial={{}} onSubmit={onSubmit} />));

    // Fill required fields
    await user.selectOptions(screen.getByLabelText("Referrer"), "1");
    await user.type(screen.getByLabelText("Family Name"), "The Joneses");
    await user.type(screen.getByLabelText("Family Wish"), "A computer");
    await user.type(screen.getByLabelText("Contact Name"), "Dad Jones");
    await user.type(screen.getByLabelText("Address"), "none");
    await user.type(screen.getByLabelText("Phone Number"), "5551234567");

    await user.click(screen.getByText("Create"));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        family_name: "The Joneses",
        family_wish: "A computer",
        contact_name: "Dad Jones",
        address: "none",
        referrer_id: 1,
      })
    );
  });

  it("calls onCancel when cancel button is clicked", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();

    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} onCancel={onCancel} />));

    await user.click(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows loading state on submit button", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} loading={true} />));

    expect(screen.getByText("Saving…")).toBeInTheDocument();
  });

  /* ── Address (always required) ─────────────────────── */

  it("shows family wish help text and guide link under the Family Wish field", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Add Family" isEdit={false} initial={{}} />));

    expect(screen.getByText(/A gift for the whole household \(up to \$100, fulfilled if funds are available\)\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See the wish list guide" })).toHaveAttribute("href", "/wish-list-guide");
  });

  it("shows address as required with help text", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Add Family" isEdit={false} initial={{}} />));

    expect(screen.getByLabelText("Address")).toBeRequired();
    expect(screen.getByText("If no address, write 'none'")).toBeInTheDocument();
  });

  it("shows address and phone even when optional fields are hidden", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Add Family" isEdit={false} initial={{}} showOptionalFields={false} />));

    expect(screen.getByLabelText("Address")).toBeInTheDocument();
    expect(screen.getByLabelText("Phone Number")).toBeInTheDocument();
    expect(screen.queryByText("Bio (optional)")).not.toBeInTheDocument();
  });

  /* ── Referrer Notes (admin only) ─────────────────────────── */

  it("does not show referrer notes field by default", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));

    expect(screen.queryByText("Referrer Notes")).not.toBeInTheDocument();
  });

  it("shows referrer notes field when showReferrerNotes is true", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showReferrerNotes />));

    expect(screen.getByText("Referrer Notes")).toBeInTheDocument();
  });

  it("pre-fills referrer notes from initial data", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showReferrerNotes />));

    const textareas = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
    const notesTextarea = textareas.find((t) => t.value === mockFamilyDetail.referrer_notes);
    expect(notesTextarea).toBeTruthy();
  });

  it("sends referrer_notes in submit payload", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      wrap(
        <FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showReferrerNotes onSubmit={onSubmit} />
      )
    );

    // Find the referrer notes textarea and change it
    const textareas = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
    const notesTextarea = textareas.find((t) => t.value === mockFamilyDetail.referrer_notes);
    expect(notesTextarea).toBeTruthy();
    await user.clear(notesTextarea!);
    await user.type(notesTextarea!, "New note text");

    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        referrer_notes: "New note text",
      })
    );
  });

  it("shows character counter for referrer notes", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showReferrerNotes />));

    // Character counter should show current length / 1000
    expect(screen.getByText(new RegExp(`${mockFamilyDetail.referrer_notes!.length}/1000`))).toBeInTheDocument();
  });

  /* ── Cash Only (admin only) ─────────────────────────── */

  it("does not show the cash-only checkbox by default", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));

    expect(screen.queryByLabelText("Cash only")).not.toBeInTheDocument();
  });

  it("shows the cash-only checkbox when showCashOnly is true", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showCashOnly />));

    expect(screen.getByLabelText("Cash only")).toBeInTheDocument();
    expect(screen.getByText(/already shopping/)).toBeInTheDocument();
  });

  it("pre-fills the cash-only checkbox from initial data", () => {
    render(
      wrap(
        <FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={{ ...mockFamilyDetail, cash_only: true }} showCashOnly />
      )
    );

    expect(screen.getByLabelText("Cash only")).toBeChecked();
  });

  it("sends cash_only in the submit payload when toggled", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showCashOnly onSubmit={onSubmit} />)
    );

    await user.click(screen.getByLabelText("Cash only"));
    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ cash_only: true }));
  });

  /* ── Delivery method (admin only) ──────────────────── */

  it("does not show the delivery method field by default", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));

    expect(screen.queryByLabelText("Delivery Method")).not.toBeInTheDocument();
  });

  it("shows the delivery method field when showDeliveryMethod is true", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showDeliveryMethod />));

    expect(screen.getByLabelText("Delivery Method")).toBeInTheDocument();
  });

  it("offers Pickup, Delivery, and Other", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      wrap(
        <FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showDeliveryMethod onSubmit={onSubmit} />
      )
    );

    const select = screen.getByLabelText("Delivery Method") as HTMLSelectElement;
    expect(Array.from(select.querySelectorAll("option"), (o) => (o as HTMLOptionElement).value)).toEqual([
      "",
      "pickup",
      "delivery",
      "other",
    ]);
    expect(Array.from(select.querySelectorAll("option"), (o) => o.textContent)).toEqual([
      "No delivery method",
      "Pickup",
      "Delivery",
      "Other",
    ]);

    await user.selectOptions(select, "other");
    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ delivery_method: "other" }));
  });

  it("pre-fills the delivery method from initial data", () => {
    render(
      wrap(
        <FamilyForm
          {...defaultProps}
          title="Edit Family"
          isEdit={true}
          initial={{ ...mockFamilyDetail, delivery_method: "delivery" }}
          showDeliveryMethod
        />
      )
    );

    expect(screen.getByLabelText("Delivery Method")).toHaveValue("delivery");
  });

  it("sends an empty-string delivery method so the backend clears it", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      wrap(
        <FamilyForm
          {...defaultProps}
          title="Edit Family"
          isEdit={true}
          initial={{ ...mockFamilyDetail, delivery_method: "pickup" }}
          showDeliveryMethod
          onSubmit={onSubmit}
        />
      )
    );

    await user.selectOptions(screen.getByLabelText("Delivery Method"), "");
    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ delivery_method: "" }));
  });

  it("hides the delivery schedule controls unless showDeliverySchedule is set", () => {
    render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));

    expect(screen.queryByLabelText("Delivery Date")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Delivery Time")).not.toBeInTheDocument();
  });

  it("sends the delivery schedule when set", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      wrap(
        <FamilyForm
          {...defaultProps}
          title="Edit Family"
          isEdit={true}
          initial={mockFamilyDetail}
          showDeliverySchedule
          onSubmit={onSubmit}
        />
      )
    );

    await user.type(screen.getByLabelText("Delivery Date"), "2026-12-15");
    await user.selectOptions(screen.getByLabelText("Delivery Time"), "morning");
    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ delivery_date: "2026-12-15", delivery_time: "morning" }));
  });

  it("pre-fills the delivery schedule from initial data", () => {
    render(
      wrap(
        <FamilyForm
          {...defaultProps}
          title="Edit Family"
          isEdit={true}
          initial={{ ...mockFamilyDetail, delivery_date: "2026-12-15", delivery_time: "evening" }}
          showDeliverySchedule
        />
      )
    );

    expect(screen.getByLabelText("Delivery Date")).toHaveValue("2026-12-15");
    expect(screen.getByLabelText("Delivery Time")).toHaveValue("evening");
  });

  it("sends empty-string delivery fields so the backend clears them", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      wrap(
        <FamilyForm
          {...defaultProps}
          title="Edit Family"
          isEdit={true}
          initial={{ ...mockFamilyDetail, delivery_date: "2026-12-15", delivery_time: "morning" }}
          showDeliverySchedule
          onSubmit={onSubmit}
        />
      )
    );

    await user.clear(screen.getByLabelText("Delivery Date"));
    await user.selectOptions(screen.getByLabelText("Delivery Time"), "");
    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ delivery_date: "", delivery_time: "" }));
  });

  it("hides the handed-off picker unless showHandedOff is set", () => {
    const { container } = render(wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} />));
    expect(container.querySelector('input[type="datetime-local"]')).toBeNull();
  });

  it("sends the handed-off datetime as ISO UTC when picked", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(
      wrap(<FamilyForm {...defaultProps} title="Edit Family" isEdit={true} initial={mockFamilyDetail} showHandedOff onSubmit={onSubmit} />)
    );
    const picker = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    await user.type(picker, "2026-12-15T14:30");
    await user.click(screen.getByText("Update"));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ handed_off_at: expect.stringMatching(/^2026-12-15T14:30:00.*Z$/) }));
  });

  it("pre-fills the handed-off picker from initial data and clears with an empty string", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(
      wrap(
        <FamilyForm
          {...defaultProps}
          title="Edit Family"
          isEdit={true}
          initial={{ ...mockFamilyDetail, handed_off_at: "2026-12-15T14:30:00Z" }}
          showHandedOff
          onSubmit={onSubmit}
        />
      )
    );
    const picker = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(picker.value).toMatch(/^2026-12-15T14:30$/);
    await user.clear(picker);
    await user.click(screen.getByText("Update"));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ handed_off_at: "" }));
  });

  it("groups the delivery controls in one row on wide screens", () => {
    render(
      wrap(
        <FamilyForm
          {...defaultProps}
          title="Edit Family"
          isEdit={true}
          initial={mockFamilyDetail}
          deliveryUserMap={{ 7: "Dan Delivery" }}
          showDeliveryMethod
          showDeliverySchedule
        />
      )
    );

    // Person, method, date, and time share the sub-grid that goes 4-across at lg.
    const row = screen.getByLabelText("Delivery Person").closest(".lg\\:grid-cols-4");
    expect(row).not.toBeNull();
    for (const label of ["Delivery Person", "Delivery Method", "Delivery Date", "Delivery Time"]) {
      expect(row).toContainElement(screen.getByLabelText(label));
    }
  });
});
