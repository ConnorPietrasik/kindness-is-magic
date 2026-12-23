import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nowDate } from "../lib/utils";
import { MarkPurchasedDialog, type MarkPurchasedDialogWish } from "./MarkPurchasedDialog";

const baseWish: MarkPurchasedDialogWish = {
  person_given_name: "Alice",
  purchased_at: null,
  purchased_where: null,
  purchaser_note: null,
  received_at: null,
};

const defaultProps = {
  open: true,
  wish: baseWish,
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

function submitViaDialog(user: ReturnType<typeof userEvent.setup>) {
  const dialog = within(screen.getByRole("dialog"));
  return user.click(dialog.getByRole("button", { name: "Mark purchased" }));
}

describe("MarkPurchasedDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("returns null when open is false", () => {
    const { container } = render(<MarkPurchasedDialog {...defaultProps} open={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the person's name in the title", () => {
    render(<MarkPurchasedDialog {...defaultProps} />);

    expect(screen.getByText("Alice", { selector: "strong" })).toBeInTheDocument();
  });

  it("defaults the purchased date to today for an unpurchased wish", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    await submitViaDialog(user);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0]![0];
    // Default is today (Pacific calendar day, captured when the wish loaded)
    expect(payload.purchased_at).toBe(nowDate());
    // The date picker shows that same day
    expect(screen.getByLabelText("Purchased")).toHaveValue(nowDate());
    expect(payload.purchased_where).toBeNull();
    expect(payload.purchaser_note).toBe("");
    expect(payload.received_at).toBe("");
  });

  it("prefills the purchased date from the wish when already purchased", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MarkPurchasedDialog {...defaultProps} wish={{ ...baseWish, purchased_at: "2026-02-10" }} onSubmit={onSubmit} />);

    expect(screen.getByLabelText("Purchased")).toHaveValue("2026-02-10");

    await submitViaDialog(user);

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ purchased_at: "2026-02-10" }));
  });

  it("submits an edited purchased date", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    const purchasedInput = screen.getByLabelText("Purchased");
    await user.clear(purchasedInput);
    await user.type(purchasedInput, "2026-02-25");

    await submitViaDialog(user);

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ purchased_at: "2026-02-25" }));
  });

  it('submits "" purchased_at when the field is cleared', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.clear(screen.getByLabelText("Purchased"));

    await submitViaDialog(user);

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ purchased_at: "" }));
  });

  it("submits null purchased_where when left empty", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<MarkPurchasedDialog {...defaultProps} onSubmit={onSubmit} />);

    await submitViaDialog(user);

    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ purchased_where: null }));
  });

  it("shows a spinner and cancel while the wish is still loading", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<MarkPurchasedDialog {...defaultProps} wish={null} onCancel={onCancel} />);

    expect(screen.getByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByLabelText("Purchased")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows the fetch error with Try again and Close instead of the form", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onRetry = vi.fn();
    render(
      <MarkPurchasedDialog
        {...defaultProps}
        wish={null}
        error={{ response: { data: { detail: "Wish not found" } } }}
        onRetry={onRetry}
        onCancel={onCancel}
      />
    );

    expect(screen.getByText("Wish not found")).toBeInTheDocument();
    expect(screen.queryByLabelText("Purchased")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<MarkPurchasedDialog {...defaultProps} onCancel={onCancel} />);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
