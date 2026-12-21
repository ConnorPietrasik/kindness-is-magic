import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminClaim } from "../types";
import { ReassignDonorDialog } from "./ReassignDonorDialog";

const claim: AdminClaim = {
  id: 1,
  family: { id: 5, display_id: "2-1", bio: null, person_count: 2, min_age: 5, max_age: 10, deleted: false },
  family_name: "The Example Family",
  commitment_type: "gifts",
  payment_status: "paid",
  notes: null,
  created_at: "2025-11-01T00:00:00Z",
  fulfilled_at: null,
  paid_at: null,
  payment_expires_at: null,
  zeffy_payment_id: null,
  includes_groceries: false,
  donor_user_id: 1,
  donor_display_name: "Alice",
  donor_email: "alice@example.com",
  deleted_at: null,
};

const defaultProps = {
  open: true,
  claim,
  options: [
    { id: 7, display_name: "Carol" },
    { id: 9, display_name: "Dan" },
  ],
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

describe("ReassignDonorDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("returns null when closed", () => {
    const { container } = render(<ReassignDonorDialog {...defaultProps} open={false} claim={null} />);
    expect(container.firstChild).toBeNull();
  });

  it("resets the pick when reopened", async () => {
    const user = userEvent.setup();
    const utils = render(<ReassignDonorDialog {...defaultProps} />);
    await user.selectOptions(screen.getByRole("combobox", { name: "New donor" }), "7");
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();

    utils.rerender(<ReassignDonorDialog {...defaultProps} open={false} claim={null} />);
    utils.rerender(<ReassignDonorDialog {...defaultProps} />);

    expect((screen.getByRole("combobox", { name: "New donor" }) as HTMLSelectElement).value).toBe("");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("dismisses on Escape", async () => {
    const onCancel = vi.fn();
    render(<ReassignDonorDialog {...defaultProps} onCancel={onCancel} />);
    await userEvent.setup().keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("dismisses on a backdrop click", async () => {
    const onCancel = vi.fn();
    const utils = render(<ReassignDonorDialog {...defaultProps} onCancel={onCancel} />);
    await userEvent.setup().click(utils.container.children[0] as HTMLElement);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows an error and holds the picker when the donor list failed to load", () => {
    render(<ReassignDonorDialog {...defaultProps} optionsError />);

    expect(screen.getByText(/Couldn.t load donors/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "New donor" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
  });

  it("confirms through the warning before submitting", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<ReassignDonorDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.selectOptions(screen.getByRole("combobox", { name: "New donor" }), "9");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(onSubmit).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("from Alice to Dan");
    await user.click(within(dialog).getByRole("button", { name: "Yes, change donor" }));
    expect(onSubmit).toHaveBeenCalledWith(9);
  });
});
