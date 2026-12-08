import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./Button";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  // A flag, not the thrown value: getDerivedStateFromError can receive a
  // non-Error throw (throw null, throw "msg"), and using `error === null`
  // as the "did it throw" check would treat those as "no error" — React
  // would re-render the throwing child and white-screen the tree instead.
  hasError: boolean;
}

/**
 * ErrorBoundary — app-wide last-resort error screen.
 *
 * Without this, one uncaught render error tears down the entire React tree
 * and leaves the user with a blank white screen. The main way that happens:
 * a lazy page's chunk fails to load and lazyPage can't schedule its one-shot
 * recovery reload (the guard was already consumed, or sessionStorage is
 * blocked so the guard can't persist) — it rethrows so the failure surfaces
 * instead of looping, and this boundary catches it. The recovery screen
 * always offers a refresh, which fetches the current build's index.html.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Unhandled render error:", error, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-4 text-center">
        <h1 className="text-2xl font-semibold text-gray-900">Something went wrong</h1>
        <p className="max-w-md text-sm text-gray-600">The app ran into an unexpected error. Refreshing the page usually fixes it.</p>
        <Button type="button" onClick={() => window.location.reload()}>
          Refresh the page
        </Button>
      </div>
    );
  }
}
