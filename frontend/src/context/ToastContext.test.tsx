import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ToastApi } from "./ToastContext";
import { ToastContainer, useToast } from "./ToastContext";

// Helper component that uses the toast hook
function TestToastComponent({ action }: { action: (toast: ToastApi) => void }) {
  const toast = useToast();
  action(toast);
  return <div>Test</div>;
}

// Rendered without a ToastContainer — must throw on useToast()
function NoProvider() {
  useToast();
  return null;
}

afterEach(() => {
  // RTL auto-cleanup doesn't fire reliably in this vitest config, and the
  // durationMs: 0 test below intentionally leaves a toast on screen.
  cleanup();
});

describe("ToastContext", () => {
  it("shows an error toast", () => {
    const action = (t: ToastApi) => t.error("Something went wrong");
    render(
      <ToastContainer>
        <TestToastComponent action={action} />
      </ToastContainer>
    );

    expect(screen.getByText("Something went wrong")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it("shows a success toast", () => {
    const action = (t: ToastApi) => t.success("Saved successfully");
    render(
      <ToastContainer>
        <TestToastComponent action={action} />
      </ToastContainer>
    );

    expect(screen.getByText("Saved successfully")).toBeInTheDocument();
  });

  it("shows an info toast", () => {
    const action = (t: ToastApi) => t.info("Here is some info");
    render(
      <ToastContainer>
        <TestToastComponent action={action} />
      </ToastContainer>
    );

    expect(screen.getByText("Here is some info")).toBeInTheDocument();
  });

  it("renders dismiss button on each toast", () => {
    const action = (t: ToastApi) => t.error("Has dismiss button");
    render(
      <ToastContainer>
        <TestToastComponent action={action} />
      </ToastContainer>
    );

    const dismissButtons = screen.getAllByRole("button", { name: /dismiss/i });
    expect(dismissButtons.length).toBeGreaterThanOrEqual(1);
  });

  it("renders an action button and runs its callback on click", async () => {
    const onAction = vi.fn();
    const action = (t: ToastApi) => t.info("A new version of the app is available.", { actionLabel: "Refresh", onAction });
    render(
      <ToastContainer>
        <TestToastComponent action={action} />
      </ToastContainer>
    );

    expect(screen.getByText("A new version of the app is available.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));

    expect(onAction).toHaveBeenCalledTimes(1);
    // Clicking the action dismisses the toast.
    expect(screen.queryByText("A new version of the app is available.")).not.toBeInTheDocument();
  });

  it("keeps a toast with durationMs 0 until dismissed", async () => {
    vi.useFakeTimers();
    try {
      const action = (t: ToastApi) => t.info("Sticky message", { durationMs: 0 });
      render(
        <ToastContainer>
          <TestToastComponent action={action} />
        </ToastContainer>
      );

      await vi.advanceTimersByTimeAsync(60_000);
      expect(screen.getByText("Sticky message")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("throws when useToast is called outside provider", () => {
    expect(() => render(<NoProvider />)).toThrow("useToast must be used inside <ToastProvider>");
  });

  it("stacks multiple toasts", () => {
    const action = (t: ToastApi) => {
      t.error("First error");
      t.success("Success message");
      t.info("Info message");
    };
    render(
      <ToastContainer>
        <TestToastComponent action={action} />
      </ToastContainer>
    );

    expect(screen.getByText("First error")).toBeInTheDocument();
    expect(screen.getByText("Success message")).toBeInTheDocument();
    expect(screen.getByText("Info message")).toBeInTheDocument();
  });

  it("evicts the oldest toasts past the cap", () => {
    const action = (t: ToastApi) => {
      for (let i = 1; i <= 7; i++) t.error(`Error ${i}`);
    };
    render(
      <ToastContainer>
        <TestToastComponent action={action} />
      </ToastContainer>
    );

    // Cap is 5: the two oldest are gone, the five newest remain.
    expect(screen.queryByText("Error 1")).not.toBeInTheDocument();
    expect(screen.queryByText("Error 2")).not.toBeInTheDocument();
    expect(screen.getByText("Error 3")).toBeInTheDocument();
    expect(screen.getByText("Error 7")).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(5);
  });

  it("never evicts a sticky toast past the cap", () => {
    const action = (t: ToastApi) => {
      t.info("Sticky prompt", { durationMs: 0 });
      for (let i = 1; i <= 6; i++) t.error(`Error ${i}`);
    };
    render(
      <ToastContainer>
        <TestToastComponent action={action} />
      </ToastContainer>
    );

    // 7 toasts pushed, cap is 5 — but the sticky one survives and the
    // eviction falls on the oldest non-sticky toasts instead.
    expect(screen.getByText("Sticky prompt")).toBeInTheDocument();
    expect(screen.queryByText("Error 1")).not.toBeInTheDocument();
    expect(screen.queryByText("Error 2")).not.toBeInTheDocument();
    expect(screen.getByText("Error 6")).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(5);
  });

  it("renders children", () => {
    render(
      <ToastContainer>
        <div data-testid="child">Child content</div>
      </ToastContainer>
    );

    expect(screen.getByTestId("child")).toBeInTheDocument();
  });
});
