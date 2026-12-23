import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchAssignDialog } from "./BatchAssignDialog";

const defaultProps = {
  open: true,
  label: "Delivery Person",
  count: 2,
  itemOne: "family",
  itemMany: "families",
  options: [
    { id: 7, label: "Delivery Dan (ID 7)" },
    { id: 9, label: "Driver Dee (ID 9)" },
  ],
  unassignLabel: "No delivery person assigned",
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

describe("BatchAssignDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("returns null when open is false", () => {
    const { container } = render(<BatchAssignDialog {...defaultProps} open={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the selection size, pluralized", () => {
    render(<BatchAssignDialog {...defaultProps} />);

    expect(screen.getByRole("dialog")).toHaveTextContent("Assign 2 families");

    cleanup();
    render(<BatchAssignDialog {...defaultProps} count={1} />);
    expect(screen.getByRole("dialog")).toHaveTextContent("Assign 1 family");
  });

  it("offers the candidates plus the clear option", () => {
    render(<BatchAssignDialog {...defaultProps} />);

    const select = screen.getByLabelText("Delivery Person") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      "Select…",
      "No delivery person assigned",
      "Delivery Dan (ID 7)",
      "Driver Dee (ID 9)",
    ]);
  });

  it("holds the select while the candidates load", () => {
    render(<BatchAssignDialog {...defaultProps} optionsLoading />);

    // A half-populated list reads as "there is nobody to assign to".
    expect(screen.queryByLabelText("Delivery Person")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Assign" })).toBeDisabled();
  });

  it("holds the submit button until someone is picked", async () => {
    const user = userEvent.setup();
    render(<BatchAssignDialog {...defaultProps} />);

    expect(screen.getByRole("button", { name: "Assign" })).toBeDisabled();

    await user.selectOptions(screen.getByLabelText("Delivery Person"), "7");
    expect(screen.getByRole("button", { name: "Assign" })).toBeEnabled();
  });

  it("submits the picked id", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchAssignDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.selectOptions(screen.getByLabelText("Delivery Person"), "9");
    await user.click(screen.getByRole("button", { name: "Assign" }));

    expect(onSubmit).toHaveBeenCalledWith(9);
  });

  it("submits 0 for the clear option and reads Unassign once it is picked", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchAssignDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.selectOptions(screen.getByLabelText("Delivery Person"), "0");
    expect(screen.getByRole("dialog")).toHaveTextContent("Unassign 2 families");

    await user.click(screen.getByRole("button", { name: "Unassign" }));
    expect(onSubmit).toHaveBeenCalledWith(0);
  });

  it("resets the pick when reopened", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<BatchAssignDialog {...defaultProps} open={false} />);

    // Open, pick someone, then the parent closes the dialog.
    rerender(<BatchAssignDialog {...defaultProps} />);
    await user.selectOptions(screen.getByLabelText("Delivery Person"), "7");
    rerender(<BatchAssignDialog {...defaultProps} open={false} />);

    // Reopening starts from an empty pick — set during render, so no stale
    // assignee is ever on screen (and one keystroke from being sent).
    rerender(<BatchAssignDialog {...defaultProps} />);
    expect(screen.getByLabelText("Delivery Person")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Assign" })).toBeDisabled();
  });

  it("cancel closes without submitting", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchAssignDialog {...defaultProps} onCancel={onCancel} />);

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchAssignDialog {...defaultProps} onCancel={onCancel} />);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
