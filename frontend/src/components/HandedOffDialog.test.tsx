import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HandedOffDialog } from "./HandedOffDialog";

const defaultProps = {
  familyName: "The Johnsons",
  initialValue: "2026-12-15T14:30:00Z",
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

describe("HandedOffDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders nothing when closed", () => {
    const { container } = render(<HandedOffDialog {...defaultProps} open={false} />);
    expect(container.firstChild).toBeNull();
  });

  it("prefills the picker with the initial value and submits it as ISO UTC", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<HandedOffDialog {...defaultProps} open onSubmit={onSubmit} />);
    const picker = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(picker.value).toBe("2026-12-15T14:30");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith("2026-12-15T14:30:00Z");
  });

  it("submits a changed pick", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<HandedOffDialog {...defaultProps} open onSubmit={onSubmit} />);
    const picker = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    await user.clear(picker);
    await user.type(picker, "2026-12-14T09:00");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.stringMatching(/^2026-12-14T09:00:00.*Z$/));
  });

  it("shows a Change heading and Clear button when onClear is provided", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    render(<HandedOffDialog {...defaultProps} open onClear={onClear} />);
    expect(screen.getByText(/Change/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("hides the Clear button when onClear is not provided", () => {
    render(<HandedOffDialog {...defaultProps} open />);
    expect(screen.getByText(/Mark/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
  });

  it("calls onCancel from the Cancel button", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<HandedOffDialog {...defaultProps} open onCancel={onCancel} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<HandedOffDialog {...defaultProps} open onCancel={onCancel} />);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
