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

  it("returns null when open is false", () => {
    const { container } = render(<BatchMarkReceivedDialog {...defaultProps} open={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the selected count in the title", () => {
    render(<BatchMarkReceivedDialog {...defaultProps} />);

    expect(screen.getByText("2 wishes", { selector: "strong" })).toBeInTheDocument();
  });

  it("shows the singular title for one wish", () => {
    render(<BatchMarkReceivedDialog {...defaultProps} wishIds={[1]} />);

    expect(screen.getByText("1 wish", { selector: "strong" })).toBeInTheDocument();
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

  it('submits "" when the picker is emptied — the backend sentinel for clearing', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.clear(screen.getByLabelText("Received At"));

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark received" }));

    expect(onSubmit).toHaveBeenCalledWith({ wish_ids: [1, 2], received_at: "" });
  });

  it("submits only the wish ids and the date — no purchase fields", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchMarkReceivedDialog {...defaultProps} onSubmit={onSubmit} />);

    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Mark received" }));

    expect(onSubmit).toHaveBeenCalledWith({ wish_ids: [1, 2], received_at: expect.any(String) });
  });
});
