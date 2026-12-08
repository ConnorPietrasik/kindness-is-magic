import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ErrorBoundary";

function ThrowingChild(): ReactNode {
  // The exact error shape lazyPage rethrows when a chunk fails and the
  // one-shot recovery reload can't be armed.
  throw new Error("Failed to fetch dynamically imported module: /assets/x.js");
}

function NullChild(): ReactNode {
  // A literal non-Error throw: with `error === null` as the state check this
  // would read as "no error" and white-screen the tree instead.
  throw null;
}

function OkChild() {
  return <div>All good</div>;
}

beforeEach(() => {
  // React and the boundary both console.error caught errors — keep test
  // output clean.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ErrorBoundary", () => {
  it("renders children when nothing throws", () => {
    render(
      <ErrorBoundary>
        <OkChild />
      </ErrorBoundary>
    );

    expect(screen.getByText("All good")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /refresh/i })).not.toBeInTheDocument();
  });

  it("renders the recovery screen when a child throws", () => {
    render(
      <ErrorBoundary>
        <ThrowingChild />
      </ErrorBoundary>
    );

    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh the page" })).toBeInTheDocument();
  });

  it("renders the recovery screen when a child throws a non-Error value", () => {
    render(
      <ErrorBoundary>
        <NullChild />
      </ErrorBoundary>
    );

    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh the page" })).toBeInTheDocument();
  });

  it("reloads the page when Refresh is clicked", async () => {
    const reloadSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", { value: { reload: reloadSpy }, configurable: true, writable: true });
    try {
      render(
        <ErrorBoundary>
          <ThrowingChild />
        </ErrorBoundary>
      );

      await userEvent.click(screen.getByRole("button", { name: "Refresh the page" }));
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", { value: originalLocation, configurable: true, writable: true });
    }
  });
});
