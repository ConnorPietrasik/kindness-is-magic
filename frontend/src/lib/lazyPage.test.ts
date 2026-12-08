import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearChunkReloadFlag, isChunkLoadError, loadWithChunkReload, resetReloadGuard } from "./lazyPage";

const CHUNK_ERROR = new Error("Failed to fetch dynamically imported module: /assets/AdminWishes-abc123.js");

function makeChunkError(): Error {
  return new Error(CHUNK_ERROR.message);
}

/** One macrotask tick: lets the pending microtask queue settle. */
function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  // The scheduled-reload guard is module state that vitest shares across
  // tests in this file.
  resetReloadGuard();
  sessionStorage.clear();
});

describe("isChunkLoadError", () => {
  it("matches Chromium's dynamic-import failure", () => {
    expect(isChunkLoadError(new Error("Failed to fetch dynamically imported module: /assets/x.js"))).toBe(true);
  });

  it("matches Firefox and Safari wording", () => {
    expect(isChunkLoadError(new Error("error loading dynamically imported module"))).toBe(true);
    expect(isChunkLoadError(new Error("Importing a module script failed."))).toBe(true);
  });

  it("does not match unrelated errors or non-Error values", () => {
    expect(isChunkLoadError(new Error("boom"))).toBe(false);
    expect(isChunkLoadError("Failed to fetch dynamically imported module")).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
  });
});

describe("loadWithChunkReload", () => {
  it("resolves normally when the module loads", async () => {
    const reload = vi.fn();
    const module = { default: () => null };

    await expect(loadWithChunkReload(() => Promise.resolve(module), { reload })).resolves.toBe(module);
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once and stays pending while the reload is in flight", async () => {
    const reload = vi.fn();
    const error = makeChunkError();

    const pending = loadWithChunkReload(() => Promise.reject(error), { reload });
    let settled = false;
    pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );

    await tick();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("kim:chunk-reload-attempted")).toBe("1");
    // Settling — even with the error — would let React surface it to the
    // top-level ErrorBoundary and flash the crash screen over the app while
    // the reload fetches the fresh index.html; the spinner must stay up.
    expect(settled).toBe(false);
  });

  it("does not reload again when the attempt flag is already set", async () => {
    const reload = vi.fn();
    sessionStorage.setItem("kim:chunk-reload-attempted", "1");
    const error = makeChunkError();

    await expect(loadWithChunkReload(() => Promise.reject(error), { reload })).rejects.toBe(error);
    expect(reload).not.toHaveBeenCalled();
  });

  it("keeps the guard armed when a load resolves after the reload is scheduled", async () => {
    const reload = vi.fn();
    void loadWithChunkReload(() => Promise.reject(makeChunkError()), { reload });
    await tick();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(sessionStorage.getItem("kim:chunk-reload-attempted")).toBe("1");

    // A chunk request that was already in flight can still resolve after the
    // recovery reload was scheduled — its re-arm must be skipped, or the
    // flag would be gone by the time the reload lands and a genuinely broken
    // chunk could trigger a second recovery reload.
    const module = { default: () => null };
    await expect(loadWithChunkReload(() => Promise.resolve(module), { reload })).resolves.toBe(module);
    expect(sessionStorage.getItem("kim:chunk-reload-attempted")).toBe("1");
  });

  it("rethrows non-chunk errors without reloading or flagging", async () => {
    const reload = vi.fn();
    const error = new Error("TypeError: cannot read property of undefined");

    await expect(loadWithChunkReload(() => Promise.reject(error), { reload })).rejects.toBe(error);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("kim:chunk-reload-attempted")).toBeNull();
  });

  it("does not reload when the guard cannot persist (blocked storage)", async () => {
    const reload = vi.fn();
    // jsdom's Storage is a Proxy wrapper, so the spy must go on the prototype.
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = makeChunkError();

    await expect(loadWithChunkReload(() => Promise.reject(error), { reload })).rejects.toBe(error);
    // The one-shot flag can't survive a reload it can't be written for, so
    // the recovery reload is skipped rather than looping on every failure.
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("kim:chunk-reload-attempted")).toBeNull();

    setItemSpy.mockRestore();
    warn.mockRestore();
  });

  it("never throws when the sessionStorage property itself is denied", async () => {
    // Blocked site data can make the property access throw (SecurityError),
    // before any storage operation runs — the safe* helpers never get a
    // chance. The flag helpers must degrade to "no flag" instead.
    const accessSpy = vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      // Success path: the clearChunkReloadFlag re-arm must not break loading.
      const module = { default: () => null };
      await expect(loadWithChunkReload(() => Promise.resolve(module))).resolves.toBe(module);

      // Error path: the original chunk error propagates untouched, and the
      // reload is skipped because the guard can't be armed.
      const reload = vi.fn();
      const error = makeChunkError();
      await expect(loadWithChunkReload(() => Promise.reject(error), { reload })).rejects.toBe(error);
      expect(reload).not.toHaveBeenCalled();
    } finally {
      accessSpy.mockRestore();
    }
  });

  it("clearChunkReloadFlag re-arms the one-shot reload", async () => {
    const reload = vi.fn();
    sessionStorage.setItem("kim:chunk-reload-attempted", "1");
    clearChunkReloadFlag();

    void loadWithChunkReload(() => Promise.reject(makeChunkError()), { reload });
    await tick();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("re-arms the guard after a successful chunk load", async () => {
    const reload = vi.fn();
    sessionStorage.setItem("kim:chunk-reload-attempted", "1");
    const module = { default: () => null };

    await expect(loadWithChunkReload(() => Promise.resolve(module), { reload })).resolves.toBe(module);
    expect(reload).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("kim:chunk-reload-attempted")).toBeNull();
  });
});
