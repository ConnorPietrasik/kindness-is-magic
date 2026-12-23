import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nowDate } from "../lib/utils";
import { BatchMarkPurchasedDialog } from "./BatchMarkPurchasedDialog";

const defaultProps = {
  open: true,
  wishIds: [1, 2],
  // None of the selected wishes carry a received date, so the empty picker
  // clears nothing — the common, un-gated path.
  receivedDateCount: 0,
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

describe("BatchMarkPurchasedDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /** Click through the received-date-clearing confirm gate. */
  async function confirmClear(user: ReturnType<typeof userEvent.setup>) {
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Yes, mark purchased" }));
  }

  it("returns null when open is false", () => {
    const { container } = render(<BatchMarkPurchasedDialog {...defaultProps} open={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the selected count in the title", () => {
    render(<BatchMarkPurchasedDialog {...defaultProps} />);

    expect(screen.getByText("2 wishes", { selector: "strong" })).toBeInTheDocument();
  });

  it("shows the singular title for one wish", () => {
    render(<BatchMarkPurchasedDialog {...defaultProps} wishIds={[1]} />);

    expect(screen.getByText("1 wish", { selector: "strong" })).toBeInTheDocument();
  });

  it("defaults the purchased date to today and submits it", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0]![0];
    // Default is today (Pacific calendar day, captured when the dialog opened)
    expect(payload.purchased_at).toBe(nowDate());
    // The date picker shows that same day
    expect(screen.getByLabelText("Purchased")).toHaveValue(nowDate());
    expect(payload.purchased_where).toBeNull();
    expect(payload.received_at).toBe("");
  });

  it("submits an edited purchased date", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    const purchasedInput = screen.getByLabelText("Purchased");
    await user.clear(purchasedInput);
    await user.type(purchasedInput, "2026-02-25");

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ purchased_at: "2026-02-25" }));
  });

  it('submits "" purchased_at when the field is cleared', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.clear(screen.getByLabelText("Purchased"));

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ purchased_at: "" }));
  });

  it("submits the selected wish ids with the entered location", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Purchased Where"), "Amazon");
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ wish_ids: [1, 2], purchased_where: "Amazon", received_at: "", purchased_at: expect.any(String) })
    );
  });

  it("submits null purchased_where when left empty", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ wish_ids: [1, 2], purchased_where: null, received_at: "", purchased_at: expect.any(String) })
    );
  });

  it("marks straight through with no warning when nothing has a received date", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    // The clear sentinel goes out regardless — there is just nothing to lose
    expect(screen.queryByText(/clears the received date/)).not.toBeInTheDocument();

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("warns which wishes the empty picker will clear", async () => {
    const user = userEvent.setup();
    render(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={1} />);

    expect(screen.getByText("Left empty, this clears the received date off 1 of the 2 selected wishes.")).toBeInTheDocument();

    // A date in the picker overwrites instead, so the warning stands down
    await user.type(screen.getByLabelText("Received At (optional)"), "2026-02-25");
    expect(screen.queryByText(/clears the received date/)).not.toBeInTheDocument();
  });

  it("names the whole batch when every selected wish has a received date", async () => {
    render(<BatchMarkPurchasedDialog {...defaultProps} wishIds={[1, 2]} receivedDateCount={2} />);

    expect(screen.getByText("Left empty, this clears the received date off 2 selected wishes.")).toBeInTheDocument();
  });

  it("confirms before clearing the received dates the empty picker would wipe", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={2} onSubmit={onSubmit} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    const confirm = screen.getByRole("alertdialog");
    expect(confirm).toHaveTextContent("Mark 2 wishes as purchased?");
    expect(confirm).toHaveTextContent("2 of them already have a received date");
    expect(onSubmit).not.toHaveBeenCalled();

    await confirmClear(user);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ received_at: "" }));
  });

  it("Cancel on the confirm returns to the dialog without submitting", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={2} onSubmit={onSubmit} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    const confirm = screen.getByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("does not confirm when a received date is entered", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={2} onSubmit={onSubmit} />);

    await user.type(screen.getByLabelText("Received At (optional)"), "2026-02-25");
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ received_at: "2026-02-25" }));
  });

  it("shows Marking… on the submit button while a confirmed clear is in flight", async () => {
    const user = userEvent.setup();
    // Confirming hands off to the parent mutation and closes the confirm, so
    // the in-flight label lives on the dialog's submit button.
    const { rerender } = render(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={1} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));
    await confirmClear(user);
    rerender(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={1} loading />);

    expect(dialog.getByRole("button", { name: "Marking…" })).toBeDisabled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("resets the confirm on reopen", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={2} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    // Parent closes the dialog (Cancel / a finished mutation)
    rerender(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={2} open={false} />);
    rerender(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={2} />);

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} onCancel={onCancel} />);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("Escape dismisses the clearing confirm first, not the dialog", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchMarkPurchasedDialog {...defaultProps} receivedDateCount={1} onCancel={onCancel} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark purchased" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
