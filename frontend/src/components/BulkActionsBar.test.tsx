import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BulkActionsBar } from "./BulkActionsBar";
import { Button } from "./Button";

afterEach(cleanup);

const bar = (count: number, onClear = vi.fn()) =>
  render(
    <BulkActionsBar count={count} onClear={onClear}>
      <Button disabled={count === 0}>Mark purchased ({count})</Button>
      <Button disabled={count === 0}>Mark printed ({count})</Button>
    </BulkActionsBar>
  );

describe("BulkActionsBar", () => {
  it("labels the strip and says what a click would act on", () => {
    bar(0);

    expect(screen.getByText("Bulk actions")).toBeInTheDocument();
    expect(screen.getByText("Nothing selected")).toBeInTheDocument();
    // The buttons stay visible while disabled, so the strip never jumps
    expect(screen.getByRole("button", { name: "Mark purchased (0)" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Mark printed (0)" })).toBeDisabled();
    // Clear selection stays rendered (disabled) too, for the same reason
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeDisabled();
  });

  it("shows the live count and offers to clear the selection", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    bar(3, onClear);

    expect(screen.getByText("3 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark purchased (3)" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Clear selection" }));
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("hides Clear selection when the page passes no onClear", () => {
    render(
      <BulkActionsBar count={2}>
        <Button>Do</Button>
      </BulkActionsBar>
    );

    expect(screen.queryByRole("button", { name: "Clear selection" })).not.toBeInTheDocument();
  });
});
