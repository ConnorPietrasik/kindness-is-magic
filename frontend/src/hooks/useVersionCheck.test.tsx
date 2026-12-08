import { act, cleanup, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastContainer } from "../context/ToastContext";
import { TEST_BUILD_ID } from "../test/buildId";
import { CHECK_INTERVAL_MS, CHECK_TIMEOUT_MS, useVersionCheck } from "./useVersionCheck";

function wrap() {
  return ({ children }: { children: ReactNode }) => <ToastContainer>{children}</ToastContainer>;
}

function mockFetch(jsonBody: unknown, ok = true) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    json: async () => jsonBody,
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function mockFetchRejects() {
  const fetchMock = vi.fn().mockRejectedValue(new Error("network down"));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  // RTL auto-cleanup doesn't fire reliably in this vitest config; without it,
  // earlier tests' hooks stay mounted and their visibilitychange listeners
  // and toasts leak into the next test.
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * Assert the hook stayed silent — but only *after* the check has actually
 * run. `waitFor(() => no alert)` passes vacuously before the mocked fetch
 * resolves, so flush the fetch promise chain first (a macrotask tick lets
 * every pending microtask in check() settle) and let React commit.
 */
async function expectStaysSilent() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(screen.queryAllByRole("alert")).toHaveLength(0);
  expect(screen.queryByText(/new version/i)).not.toBeInTheDocument();
}

describe("useVersionCheck", () => {
  it("fetches the manifest with a cache-busting query on mount", async () => {
    const fetchMock = mockFetch({ buildId: TEST_BUILD_ID });
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/^\/version\.json\?t=\d+$/);
    expect(options).toMatchObject({ cache: "no-store" });
    // A stalled request must be bounded — an unbounded one would pin the
    // in-flight guard and kill every later check.
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it("shows no toast when the deployed build matches", async () => {
    mockFetch({ buildId: TEST_BUILD_ID });
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    await expectStaysSilent();
  });

  it("prompts with a Refresh action when the deployed build differs", async () => {
    mockFetch({ buildId: "a-newer-build" });
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    expect(await screen.findByText("A new version of the app is available.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
  });

  it("prompts only once even when checks keep firing", async () => {
    const fetchMock = mockFetch({ buildId: "a-newer-build" });
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    await screen.findByText("A new version of the app is available.");
    document.dispatchEvent(new Event("visibilitychange"));

    // After the prompt, the hook's visibilitychange listener has been torn
    // down and the guard short-circuits any remaining tick — so no extra
    // calls and exactly one toast.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("A new version of the app is available.")).toHaveLength(1);
  });

  it("re-checks when the tab becomes visible", async () => {
    const fetchMock = mockFetch({ buildId: TEST_BUILD_ID });
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    document.dispatchEvent(new Event("visibilitychange"));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("stays silent when the request fails (offline, DNS failure, …)", async () => {
    mockFetchRejects();
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    await expectStaysSilent();
  });

  it("a stalled request releases the in-flight guard once the timeout fires", async () => {
    vi.useFakeTimers();
    try {
      // Controllable stand-in for AbortSignal.timeout(...) — the test fires
      // the abort itself rather than depending on fake-timer support for it.
      const controller = new AbortController();
      vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
      // A fetch that only settles when its signal aborts — a request stalled
      // long enough for the timeout to fire.
      const fetchMock = vi.fn((_url: string, options?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(options.signal?.reason));
        });
      });
      vi.stubGlobal("fetch", fetchMock);
      renderHook(() => useVersionCheck(), { wrapper: wrap() });

      // The mount check is synchronous up to the fetch call, and the fetch is
      // bounded by the timeout.
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(AbortSignal.timeout).toHaveBeenCalledWith(CHECK_TIMEOUT_MS);

      // The timeout fires; the rejection hits check()'s catch and `finally`
      // clears `inFlight`.
      await act(async () => {
        controller.abort();
      });

      // The next interval tick gets through — with the guard still pinned it
      // would short-circuit and the count would stay at 1.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays silent on a non-OK response", async () => {
    mockFetch({ detail: "Not Found" }, false);
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    await expectStaysSilent();
  });

  it("stays silent on a non-JSON manifest (e.g. a proxy answering with HTML)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      })
    );
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    await expectStaysSilent();
  });

  it("ignores a manifest without a string buildId", async () => {
    mockFetch({ buildId: 42 });
    renderHook(() => useVersionCheck(), { wrapper: wrap() });

    await expectStaysSilent();
  });
});
