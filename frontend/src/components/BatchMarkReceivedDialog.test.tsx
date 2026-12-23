import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nowDate } from "../lib/utils";
import { BatchMarkReceivedDialog } from "./BatchMarkReceivedDialog";

const defaultProps = {
  open: true,
  wishIds: [1, 2],
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

describe("BatchMarkReceivedDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /** Click through the destructive-direction confirm gate. */
  async function confirmClear(user: ReturnType<typeof userEvent.setup>) {
    const confirm = await screen.findByRole("alertdialog");
    await user.click(within(confirm).getByRole("button", { name: "Yes, unmark" }));
  }

  it("returns null when open is false", () => {
    const { container } = render(<BatchMarkReceivedDialog {...defaultProps} open={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the selected count in the title", () => {
    render(<BatchMarkReceivedDialog {...defaultProps} />);

    expect(screen.getByText("2 wishes", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent("Mark 2 wishes as received");
  });

  it("shows the singular title for one wish", () => {
    render(<BatchMarkReceivedDialog {...defaultProps} wishIds={[1]} />);

    expect(screen.getByText("1 wish", { selector: "strong" })).toBeInTheDocument();
  });

  it("hints that emptying the date unmarks", () => {
    render(<BatchMarkReceivedDialog {...defaultProps} />);

    expect(screen.getByText("Emptying the date unmarks instead of marking.")).toBeInTheDocument();
  });

  it("resets to today's date and the marking form when reopened", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BatchMarkReceivedDialog {...defaultProps} open={false} />);

    // Open, clear the date into the destructive form, cancel — the parent
    // closes the dialog.
    rerender(<BatchMarkReceivedDialog {...defaultProps} />);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    rerender(<BatchMarkReceivedDialog {...defaultProps} open={false} />);

    // Reopening starts from the marking form again, pre-filled with today —
    // never a flash of the Unmark form (set during render, not an effect).
    rerender(<BatchMarkReceivedDialog {...defaultProps} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("Mark 2 wishes as received");
    expect(screen.getByLabelText("Received At")).toHaveValue(nowDate());
    expect(screen.getByRole("button", { name: "Clear" })).toBeEnabled();
  });

  it("defaults the received date to today and submits it", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    // The date picker shows today (Pacific calendar day, captured when the dialog opened)
    expect(screen.getByLabelText("Received At")).toHaveValue(nowDate());

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark received" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({ wish_ids: [1, 2], received_at: nowDate() });
  });

  it("submits an edited received date", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    const receivedInput = screen.getByLabelText("Received At");
    await user.clear(receivedInput);
    await user.type(receivedInput, "2026-02-25");

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark received" }));

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ received_at: "2026-02-25" }));
  });

  it('submits "" when the picker is emptied by hand — the backend sentinel for clearing', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.clear(screen.getByLabelText("Received At"));

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Unmark" }));
    await confirmClear(user);

    expect(onSubmit).toHaveBeenCalledWith({ wish_ids: [1, 2], received_at: "" });
  });

  it("Clear empties the picker, so submitting sends the clear sentinel", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByLabelText("Received At")).toHaveValue("");

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Unmark" }));
    await confirmClear(user);

    expect(onSubmit).toHaveBeenCalledWith({ wish_ids: [1, 2], received_at: "" });
  });

  it("confirms the destructive unmark, and Cancel returns to the dialog without submitting", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.click(screen.getByRole("button", { name: "Clear" }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Unmark" }));

    const confirm = screen.getByRole("alertdialog");
    expect(confirm).toHaveTextContent("Unmark 2 wishes as received?");

    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("marks straight through with no confirmation", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark received" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("flips the title and submit label to Unmark once the date is cleared", async () => {
    const user = userEvent.setup();
    render(<BatchMarkReceivedDialog {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: "Clear" }));

    expect(screen.getByRole("dialog")).toHaveTextContent("Unmark 2 wishes as received");
    expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Unmark" })).toBeInTheDocument();
  });

  it("shows Unmarking… on the submit button while a clear is in flight", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BatchMarkReceivedDialog {...defaultProps} />);

    await user.click(screen.getByRole("button", { name: "Clear" }));
    const dialog = within(screen.getByRole("dialog"));
    // Confirming closes the confirm and hands off to the parent mutation, so
    // the in-flight label lives on the main dialog's submit button, not the
    // confirm (which is gone by then).
    await user.click(dialog.getByRole("button", { name: "Unmark" }));
    await confirmClear(user);
    rerender(<BatchMarkReceivedDialog {...defaultProps} loading />);

    expect(dialog.getByRole("button", { name: "Unmarking…" })).toBeDisabled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("disables Clear once the picker is already empty", async () => {
    const user = userEvent.setup();
    render(<BatchMarkReceivedDialog {...defaultProps} />);

    const clear = screen.getByRole("button", { name: "Clear" });
    expect(clear).toBeEnabled();

    await user.clear(screen.getByLabelText("Received At"));
    expect(clear).toBeDisabled();
  });

  it("disables Clear while the mark is in flight", () => {
    render(<BatchMarkReceivedDialog {...defaultProps} loading />);

    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled();
  });

  it("submits only the wish ids and the date — no purchase fields", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark received" }));

    expect(onSubmit).toHaveBeenCalledWith({ wish_ids: [1, 2], received_at: expect.any(String) });
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onCancel={onCancel} />);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("Escape dismisses the unmark confirm first, not the dialog", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onCancel={onCancel} />);

    await user.clear(screen.getByLabelText("Received At"));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Unmark" }));
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
