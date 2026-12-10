import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReferrerDetail, ReferrerPayload } from "../types";
import { ReferrerForm } from "./ReferrerForm";

/** `FAMILY_LIMIT_ERROR` from lib/validators, spelled out so a wording change has to be deliberate. */
const LIMIT_ERROR = "Family limit must be a whole number between 1 and 999";

const mockReferrerDetail: ReferrerDetail = {
  id: 1,
  name: "Jane Smith",
  family_limit: 5,
  phone_number: "555-123-4567",
  pickup_window: null,
  family_invite_code: "abc123",
  family_count: 2,
  approval_status: "approved",
  approved_by_admin_name: "Admin User",
  approved_at: "2025-01-01T00:00:00Z",
  created_at: "2025-01-01T00:00:00Z",
  deleted_at: null,
  invite_count: null,
  email: null,
};

describe("ReferrerForm", () => {
  afterEach(() => {
    cleanup();
  });

  const defaultProps = {
    title: "Test Form",
    onSubmit: vi.fn(),
    onCancel: vi.fn(),
  };

  /* ── Rendering ──────────────────────────────────────────── */

  it("renders title when provided", () => {
    render(<ReferrerForm {...defaultProps} initial={{}} />);
    expect(screen.getByText("Test Form")).toBeInTheDocument();
  });

  it("does not render title when omitted", () => {
    render(<ReferrerForm {...defaultProps} title={undefined} initial={{}} />);
    expect(screen.queryByText("Test Form")).not.toBeInTheDocument();
  });

  it("keeps user input when the same referrer refetches (new initial object identity)", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<ReferrerForm {...defaultProps} title="Edit" isEdit={true} initial={mockReferrerDetail} />);
    await user.type(screen.getByLabelText("Name"), " X");

    // A background refetch delivers a new object for the same referrer id
    rerender(<ReferrerForm {...defaultProps} title="Edit" isEdit={true} initial={{ ...mockReferrerDetail }} />);

    expect(screen.getByLabelText("Name")).toHaveValue("Jane Smith X");
  });

  it("repopulates the form when the edited referrer changes", async () => {
    const { rerender } = render(<ReferrerForm {...defaultProps} title="Edit" isEdit={true} initial={mockReferrerDetail} />);

    rerender(
      <ReferrerForm {...defaultProps} title="Edit" isEdit={true} initial={{ ...mockReferrerDetail, id: 99, name: "Other Referrer" }} />
    );

    expect(screen.getByLabelText("Name")).toHaveValue("Other Referrer");
  });

  it("renders Create button in create mode", () => {
    render(<ReferrerForm {...defaultProps} initial={{}} isEdit={false} />);
    expect(screen.getByText("Create")).toBeInTheDocument();
  });

  it("renders Update button in edit mode", () => {
    render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} />);
    expect(screen.getByText("Update")).toBeInTheDocument();
  });

  it("renders Cancel button", () => {
    render(<ReferrerForm {...defaultProps} initial={{}} />);
    expect(screen.getByText("Cancel")).toBeInTheDocument();
  });

  it("wraps content in Card by default", () => {
    const { container } = render(<ReferrerForm {...defaultProps} initial={{}} />);
    // Card renders a <div> with rounded-xl bg-white shadow-sm
    expect(container.querySelector('div[class*="rounded-xl"][class*="bg-white"]')).toBeInTheDocument();
  });

  it("renders without Card wrapper when wrapper=false", () => {
    const { container } = render(<ReferrerForm {...defaultProps} initial={{}} wrapper={false} />);
    expect(container.querySelector('div[class*="rounded-xl"][class*="bg-white"]')).not.toBeInTheDocument();
  });

  /* ── Pre-filling ────────────────────────────────────────── */

  it("pre-fills fields from initial values", () => {
    render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} />);

    expect(screen.getByLabelText("Name")).toHaveValue("Jane Smith");
    expect(screen.getByLabelText("Family Limit")).toHaveValue(5);
  });

  it("does not leak ReferrerDetail-only fields into form state", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} onSubmit={onSubmit} />);

    // Submit without changes
    await user.type(screen.getByLabelText("Name"), "x");
    await user.click(screen.getByText("Update"));

    const payload = onSubmit.mock.calls[0]![0] as ReferrerPayload;
    // These fields exist on ReferrerDetail but NOT on ReferrerPayload
    expect("id" in payload).toBe(false);
    expect("approval_status" in payload).toBe(false);
    expect("family_invite_code" in payload).toBe(false);
    expect("family_count" in payload).toBe(false);
  });

  /* ── Family limit ───────────────────────────────────────── */

  it("allows the family limit field to be cleared", async () => {
    const user = userEvent.setup();
    render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} />);

    const limitInput = screen.getByLabelText("Family Limit");
    await user.clear(limitInput);

    // Stays blank instead of snapping back to the previous value
    expect(limitInput).toHaveValue(null);
  });

  it("clears then re-types a family limit and submits the new value", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} onSubmit={onSubmit} />);

    const limitInput = screen.getByLabelText("Family Limit");
    await user.clear(limitInput);
    await user.type(limitInput, "12");
    expect(limitInput).toHaveValue(12);

    await user.click(screen.getByText("Update"));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ family_limit: 12 }));
  });

  it("does not submit an empty family limit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} onSubmit={onSubmit} />);

    await user.clear(screen.getByLabelText("Family Limit"));
    /* fireEvent (not user.click): jsdom runs the input's HTML constraint validation
       (required/min/max) on submit-button clicks, and the browser's own message replaces
       the app's — dispatching submit directly reaches the app-level backstop. */
    fireEvent.submit(container.querySelector("form")!);

    expect(screen.getByText(LIMIT_ERROR)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("does not submit an out-of-range family limit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} onSubmit={onSubmit} />);

    await user.clear(screen.getByLabelText("Family Limit"));
    await user.type(screen.getByLabelText("Family Limit"), "1000");
    fireEvent.submit(container.querySelector("form")!);

    expect(screen.getByText(LIMIT_ERROR)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("reports every invalid field at once rather than one per submit", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<ReferrerForm {...defaultProps} initial={{ name: "Test" }} onSubmit={onSubmit} />);

    await user.clear(screen.getByLabelText("Family Limit"));
    await user.clear(screen.getByLabelText("Phone Number"));
    fireEvent.submit(container.querySelector("form")!);

    expect(screen.getByText("Phone number is required")).toBeInTheDocument();
    expect(screen.getByText(LIMIT_ERROR)).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("clears the family limit error once the field is filled in", async () => {
    const user = userEvent.setup();
    const { container } = render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} />);

    await user.clear(screen.getByLabelText("Family Limit"));
    fireEvent.submit(container.querySelector("form")!);
    expect(screen.getByText(LIMIT_ERROR)).toBeInTheDocument();

    await user.type(screen.getByLabelText("Family Limit"), "7");
    expect(screen.queryByText(LIMIT_ERROR)).not.toBeInTheDocument();
  });

  it("clears field errors when the edited referrer changes", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} isEdit={true} />);

    await user.clear(screen.getByLabelText("Family Limit"));
    fireEvent.submit(container.querySelector("form")!);
    expect(screen.getByText(LIMIT_ERROR)).toBeInTheDocument();

    // A background navigation to a different referrer repopulates the form
    rerender(<ReferrerForm {...defaultProps} initial={{ ...mockReferrerDetail, id: 99, name: "Other Referrer" }} isEdit={true} />);

    expect(screen.getByLabelText("Name")).toHaveValue("Other Referrer");
    expect(screen.getByLabelText("Family Limit")).toHaveValue(5);
    expect(screen.queryByText(LIMIT_ERROR)).not.toBeInTheDocument();
  });

  /* ── Submission ─────────────────────────────────────────── */

  it("calls onSubmit with form data when all fields are valid", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <ReferrerForm
        {...defaultProps}
        initial={{ name: "New Referrer", family_limit: 3, phone_number: "5559876543" }}
        isEdit={false}
        onSubmit={onSubmit}
      />
    );

    await user.click(screen.getByText("Create"));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "New Referrer",
        family_limit: 3,
        phone_number: "5559876543",
      })
    );
  });

  it("calls onCancel when cancel button is clicked", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();

    render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} onCancel={onCancel} />);

    await user.click(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows loading state on submit button", () => {
    render(<ReferrerForm {...defaultProps} initial={mockReferrerDetail} loading={true} />);
    expect(screen.getByText("Saving\u2026")).toBeInTheDocument();
  });

  /* ── Pickup window ──────────────────────────────────────── */

  it("sends pickup_window in submit payload", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <ReferrerForm {...defaultProps} initial={{ name: "New Referrer", family_limit: 3, phone_number: "5559876543" }} onSubmit={onSubmit} />
    );

    // Set pickup window (find by type since OptionalLabel uses <span>, not <label>)
    const pickupInput = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(pickupInput).toBeTruthy();
    await user.type(pickupInput!, "2025-03-20T10:00");

    await user.click(screen.getByText("Create"));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        // datetime-local value is converted back to ISO UTC on submit (no milliseconds)
        pickup_window: expect.stringMatching(/^2025-03-20T\d{2}:\d{2}:\d{2}Z$/),
      })
    );
  });

  it("pre-fills pickup window on edit and preserves value when unchanged", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    const detail = { ...mockReferrerDetail, pickup_window: "2025-02-15T14:30:00+00:00" };
    render(<ReferrerForm {...defaultProps} title="Edit" isEdit={true} initial={detail} onSubmit={onSubmit} />);

    // Verify the datetime-local input is pre-filled (local timezone format)
    const pickupInput = document.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(pickupInput).toBeTruthy();
    expect(pickupInput!.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

    // Change only the name, leave pickup window untouched
    const nameInput = screen.getByLabelText("Name") as HTMLInputElement;
    await user.clear(nameInput);
    await user.type(nameInput, "The Updateds");

    await user.click(screen.getByText("Update"));

    // When the datetime-local input is not touched, the form preserves
    // the original API value. normalizeUpdatePayload (tested in utils.test.ts)
    // handles the same-instant comparison to omit unchanged datetime fields.
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "The Updateds",
        pickup_window: detail.pickup_window,
      })
    );
  });

  /* ── Phone validation ───────────────────────────────────── */

  it("shows phone validation error when phone is empty on submit", () => {
    const onSubmit = vi.fn();
    const { container } = render(<ReferrerForm {...defaultProps} initial={{ name: "Test" }} onSubmit={onSubmit} />);

    fireEvent.submit(container.querySelector("form")!);

    expect(screen.getByText("Phone number is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("shows phone validation error when phone has too few digits", () => {
    const onSubmit = vi.fn();
    const { container } = render(<ReferrerForm {...defaultProps} initial={{ name: "Test", phone_number: "123" }} onSubmit={onSubmit} />);

    fireEvent.submit(container.querySelector("form")!);

    expect(screen.getByText("Phone number must contain 10 digits")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("clears phone error when user types into phone field", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<ReferrerForm {...defaultProps} initial={{ name: "Test" }} onSubmit={onSubmit} />);

    // Trigger error first
    fireEvent.submit(container.querySelector("form")!);
    expect(screen.getByText("Phone number is required")).toBeInTheDocument();

    // Type a valid number — error should clear
    await user.type(screen.getByLabelText("Phone Number"), "5559876543");
    expect(screen.queryByText("Phone number is required")).not.toBeInTheDocument();
  });

  it("submits successfully with valid phone number", () => {
    const onSubmit = vi.fn();
    const { container } = render(
      <ReferrerForm {...defaultProps} initial={{ name: "Test", family_limit: 1, phone_number: "5559876543" }} onSubmit={onSubmit} />
    );

    fireEvent.submit(container.querySelector("form")!);

    expect(onSubmit).toHaveBeenCalled();
  });

  /* ── autoComplete attributes ────────────────────────────── */

  it("sets autoComplete=off on name input", () => {
    render(<ReferrerForm {...defaultProps} initial={{}} />);
    expect(screen.getByLabelText("Name")).toHaveAttribute("autocomplete", "off");
  });

  it("sets autoComplete=off on family limit input", () => {
    render(<ReferrerForm {...defaultProps} initial={{}} />);
    expect(screen.getByLabelText("Family Limit")).toHaveAttribute("autocomplete", "off");
  });
});
