import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "../context/ToastContext";

/**
 * useVersionCheck — prompts for a refresh when a new build ships.
 *
 * An open SPA tab never re-fetches index.html, so it keeps running the build
 * it loaded with — old forms, old payloads, eventually dead chunk URLs. The
 * build stamps __APP_BUILD_ID__ into its bundle and writes the same value to
 * dist/version.json (version-manifest plugin in vite.config.mts). This hook
 * polls that manifest — on mount, every 30 minutes, and whenever the tab
 * becomes visible — and shows a persistent toast with a Refresh action on
 * mismatch.
 *
 * The toast prompts once per page load (a dismissed prompt stays dismissed),
 * and once it has prompted, polling stops entirely; lazyPage's chunk-reload
 * covers a tab that ignores it.
 *
 * Dev servers don't serve the manifest — the poll hits Vite's SPA HTML
 * fallback, which answers /version.json with index.html (a 200 carrying
 * HTML), so the JSON parse throws and the check silently no-ops.
 */

// Exported so tests can advance past exactly this much fake time. 30 min
// keeps an open tab's polling negligible (≤48 req/day): the visibilitychange
// check already covers the main case (a tab returning after a deploy), so
// the interval only backstops long-foregrounded tabs.
export const CHECK_INTERVAL_MS = 30 * 60_000;
export const CHECK_TIMEOUT_MS = 10_000;
const VERSION_URL = "/version.json";

function parseBuildId(data: unknown): string | null {
  if (typeof data === "object" && data !== null && "buildId" in data) {
    const { buildId } = data as Record<string, unknown>;
    if (typeof buildId === "string") return buildId;
  }
  return null;
}

export function useVersionCheck(): void {
  const toast = useToast();
  const [notified, setNotified] = useState(false);
  // Synchronous mirror of `notified`, because state commits on React's
  // schedule: the effect that tears down the visibilitychange listener only
  // runs after the commit, so an event landing in that gap would still hit
  // `check`'s stale `notified=false` closure and stack a second toast. The
  // ref is read inside `check` itself, so the once-per-page-load guarantee
  // holds regardless of commit timing; the state exists only to re-run the
  // effect and stop the polling.
  const notifiedRef = useRef(false);
  // Synchronous guard against overlapping checks: an interval tick landing
  // while a visibilitychange fetch is in flight must not start a second one —
  // otherwise both see the mismatch and stack two toasts before either sets
  // `notified`.
  const inFlight = useRef(false);

  const check = useCallback(async () => {
    if (notifiedRef.current || inFlight.current) return;
    inFlight.current = true;
    try {
      // Cache-busting query: never trust a cached copy of the manifest, even
      // if a proxy ignores the query string nginx also sets no-store on.
      // The timeout bounds how long a stalled request (captive portal, dead
      // connection) can hold `inFlight` — without it the guard would pin and
      // every later check would short-circuit for the tab's lifetime.
      const response = await fetch(`${VERSION_URL}?t=${Date.now()}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      });
      if (!response.ok) return;
      const remoteBuildId = parseBuildId(await response.json());
      if (remoteBuildId !== null && remoteBuildId !== __APP_BUILD_ID__) {
        notifiedRef.current = true;
        setNotified(true);
        toast.info("A new version of the app is available.", {
          actionLabel: "Refresh",
          onAction: () => window.location.reload(),
          durationMs: 0,
        });
      }
    } catch {
      // Offline, or no manifest (dev server) — retry on the next tick.
    } finally {
      inFlight.current = false;
    }
  }, [toast]);

  useEffect(() => {
    // Once notified, this effect re-runs with the cleanup below having torn
    // down the timer and listener — nothing left to poll.
    if (notified) return;
    void check();
    const interval = setInterval(() => void check(), CHECK_INTERVAL_MS);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [check, notified]);
}
