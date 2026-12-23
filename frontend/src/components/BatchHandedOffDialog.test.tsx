import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BatchHandedOffDialog } from "./BatchHandedOffDialog";

const defaultProps = {
  open: true,
  count: 2,
  itemOne: "family",
  itemMany: "families",
  onSubmit: vi.fn(),
  onCancel: vi.fn(),
  loading: false,
};

describe("BatchHandedOffDialog", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("returns null when open is false", () => {
    const { container } = render(<BatchHandedOffDialog {...defaultProps} open={false} />);

    expect(container.firstChild).toBeNull();
  });

  it("shows the selection size, pluralized", () => {
    render(<BatchHandedOffDialog {...defaultProps} />);

    expect(screen.getByRole("dialog")).toHaveTextContent("Mark 2 families handed off");

    cleanup();
    render(<BatchHandedOffDialog {...defaultProps} count={1} />);

    expect(screen.getByRole("dialog")).toHaveTextContent("Mark 1 family handed off");
  });

  it("prefills the picker with now and submits it as ISO UTC", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<BatchHandedOffDialog {...defaultProps} onSubmit={onSubmit} />);
    const picker = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    expect(picker.value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/));
  });

  it("submits a changed pick", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const { container } = render(<BatchHandedOffDialog {...defaultProps} onSubmit={onSubmit} />);
    const picker = container.querySelector('input[type="datetime-local"]') as HTMLInputElement;
    await user.clear(picker);
    await user.type(picker, "2026-12-14T09:00");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.stringMatching(/^2026-12-14T09:00:00.*Z$/));
  });

  it("submits null from Clear", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<BatchHandedOffDialog {...defaultProps} onSubmit={onSubmit} />);

    await user.click(screen.getByRole("button", { name: "Clear" }));

    expect(onSubmit).toHaveBeenCalledWith(null);
  });

  it("resets the pick to now when reopened", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(<BatchHandedOffDialog {...defaultProps} open={false} />);
    const picker = () => container.querySelector('input[type="datetime-local"]') as HTMLInputElement;

    rerender(<BatchHandedOffDialog {...defaultProps} />);
    await user.clear(picker());
    await user.type(picker(), "2026-12-14T09:00");
    expect(picker().value).toBe("2026-12-14T09:00");
    rerender(<BatchHandedOffDialog {...defaultProps} open={false} />);
    rerender(<BatchHandedOffDialog {...defaultProps} />);

    expect(picker().value).not.toBe("2026-12-14T09:00");
    expect(picker().value).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  });

  it("calls onCancel", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchHandedOffDialog {...defaultProps} onCancel={onCancel} />);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalled();
  });

  it("cancels on Escape", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<BatchHandedOffDialog {...defaultProps} onCancel={onCancel} />);

    await user.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
