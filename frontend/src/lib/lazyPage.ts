import { type ComponentType, type LazyExoticComponent, lazy } from "react";
import { safeGetItem, safeRemoveItem, safeSetItem } from "./utils";

/**
 * Stale-build recovery for lazily loaded pages.
 *
 * After a deploy, a tab that was open since the previous build still runs the
 * old index.html's bundle graph; navigating to a route whose content-hashed
 * chunk was deleted 404s the dynamic import, and the app breaks until a
 * manual refresh. lazyPage catches that failure and reloads once — the
 * reload fetches the fresh index.html (no-cache) and lands on the new build.
 *
 * The one-reload guard lives in sessionStorage and deliberately survives the
 * recovery reload: it is re-armed only when a chunk loads successfully (see
 * loadWithChunkReload), and re-arming is skipped once a recovery reload has
 * been scheduled — a chunk request already in flight can still resolve after
 * the reload fires, and its re-arm must not wipe the guard before the reload
 * lands. That breaks the reload loop when the failure isn't
 * actually a missing chunk (a genuine bug in the module, or a broken deploy
 * where the reload can't fix it) — after the recovery reload the failing
 * import fails again, finds the flag still set, and stops instead of reloading
 * forever. Any successful chunk load re-arms the guard, so later deploys in
 * the same tab can recover again; until then, useVersionCheck's refresh prompt
 * covers new deploys. When sessionStorage is blocked the flag can't persist at
 * all, and lazyPage skips the recovery reload rather than reload-loop (writeFlag
 * verifies the guard actually armed).
 */

const RELOAD_FLAG_KEY = "kim:chunk-reload-attempted";

// Set the moment a recovery reload is scheduled. Any chunk load that resolves
// afterwards must skip its re-arm, or a load racing the reload would delete
// the flag just before the page unloads — after the reload the failing chunk
// would find no guard and could trigger a second recovery reload.
let reloadScheduled = false;

/**
 * Test seam: clears the scheduled-reload guard. Production never needs this —
 * a scheduled reload tears down the page and its modules — but vitest reuses
 * one module instance across the tests in a file.
 */
export function resetReloadGuard(): void {
  reloadScheduled = false;
}

// The safe* helpers swallow failures on storage *operations*, but merely
// touching the `sessionStorage` property can itself throw (SecurityError when
// site data is blocked). Resolve it here so the flag helpers stay
// never-throw — otherwise every successful chunk load would crash on the
// clearChunkReloadFlag() re-arm in loadWithChunkReload.
function getStorage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

function readFlag(): string | null {
  const storage = getStorage();
  return storage ? safeGetItem(RELOAD_FLAG_KEY, storage) : null;
}

// The safe* helpers swallow storage failures (blocked storage, quota), so a
// write can silently not stick. Write-then-read-back tells us whether the
// guard actually armed: an unverifiable flag can't survive the recovery
// reload, so the caller must not reload in that case — see loadWithChunkReload.
function writeFlag(): boolean {
  const storage = getStorage();
  if (!storage) return false;
  safeSetItem(RELOAD_FLAG_KEY, "1", storage);
  return safeGetItem(RELOAD_FLAG_KEY, storage) === "1";
}

/** Clears the reload guard so the next chunk failure may reload again.
 * Called after every successful chunk load to re-arm the one-shot. */
export function clearChunkReloadFlag(): void {
  const storage = getStorage();
  if (storage) safeRemoveItem(RELOAD_FLAG_KEY, storage);
}

/**
 * Error text when a dynamic import's file can't be fetched or parsed.
 * Vite/Rollup throws these on a 404 or corrupted chunk; the exact wording is
 * browser-dependent (Chromium, Firefox, Safari each phrase it differently).
 */
const CHUNK_ERROR_PATTERNS = [
  "Failed to fetch dynamically imported module", // Chromium
  "error loading dynamically imported module", // Firefox
  "Importing a module script failed", // Safari
];

/** True for the errors a dynamic-import chunk load fails with. */
export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERROR_PATTERNS.some((pattern) => error.message.includes(pattern));
}

export interface LazyPageOptions {
  /** Injection seam for tests; defaults to a full page reload. */
  reload?: () => void;
}

/**
 * Loads a page module, reloading the app once if the chunk itself failed to
 * load (stale tab after a deploy). Errors that don't get a recovery reload
 * (non-chunk errors, an already-spent guard, a flag that can't persist) are
 * rethrown untouched; a scheduled reload keeps the promise pending — see the
 * reject branch below.
 */
export function loadWithChunkReload<T>(loader: () => Promise<T>, options: LazyPageOptions = {}): Promise<T> {
  const reload = options.reload ?? (() => window.location.reload());
  return loader().then(
    (value) => {
      // The chunk graph is loading again — re-arm the guard for the next
      // deploy, unless a recovery reload is already pending (see
      // reloadScheduled).
      if (!reloadScheduled) clearChunkReloadFlag();
      return value;
    },
    (error: unknown) => {
      if (isChunkLoadError(error) && readFlag() === null) {
        // Reload only when the one-shot guard actually persisted. If storage
        // is blocked the flag can't survive the reload, and reloading without
        // it would loop forever on a failure the reload can't fix — better to
        // surface the error (App's ErrorBoundary catches the rethrow and shows
        // a refresh screen) than to reload-loop.
        if (writeFlag()) {
          reloadScheduled = true;
          reload();
          // Stay pending instead of settling: settling — even with the error
          // — would let React surface it to the top-level ErrorBoundary and
          // flash the crash screen over the whole app while the reload
          // fetches the fresh index.html. A pending promise keeps the
          // Suspense spinner up until the new build replaces this page.
          return new Promise<T>(() => {});
        }
      }
      throw error;
    }
  );
}

/**
 * React.lazy for route pages, with stale-build chunk recovery. Signature
 * matches lazy() for the app's `() => import("./pages/X")` loaders.
 */
export function lazyPage(
  loader: () => Promise<{ default: ComponentType<unknown> }>,
  options: LazyPageOptions = {}
): LazyExoticComponent<ComponentType<unknown>> {
  return lazy(() => loadWithChunkReload(loader, options));
}
