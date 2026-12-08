import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type ToastVariant = "error" | "success" | "info";

interface Toast {
  id: number;
  variant: ToastVariant;
  message: string;
  /** Sticky toasts (durationMs: 0) survive MAX_TOASTS eviction. */
  sticky: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

/** Optional second argument for toast methods. */
export interface ToastOptions {
  /** Renders an action button with this label; clicking it dismisses the toast. */
  actionLabel?: string;
  /** Called when the action button is clicked. */
  onAction?: () => void;
  /** Overrides the variant's default display time. 0 keeps the toast until dismissed. */
  durationMs?: number;
}

export interface ToastApi {
  error: (message: string, options?: ToastOptions) => void;
  success: (message: string, options?: ToastOptions) => void;
  info: (message: string, options?: ToastOptions) => void;
  dismiss: (id: number) => void;
}

/* ------------------------------------------------------------------ */
/* Context                                                             */
/* ------------------------------------------------------------------ */

const ToastContext = createContext<ToastApi | null>(null);

export const ToastProvider = ToastContext.Provider;

/**
 * useToast — imperative toast API.
 *
 * Must be used inside a <ToastProvider>.
 * Throws if called outside the provider (developer error).
 */
export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

/* ------------------------------------------------------------------ */
/* ToastContainer — renders stacked toasts at top-right                */
/* ------------------------------------------------------------------ */

const TOAST_DURATIONS: Record<ToastVariant, number> = {
  error: 10000,
  success: 3000,
  info: 5000,
};
const MAX_TOASTS = 5;

const variantStyles: Record<ToastVariant, string> = {
  error: "bg-red-600 text-white",
  success: "bg-green-600 text-white",
  info: "bg-sky-600 text-white",
};

interface ToastContainerProps {
  children: ReactNode;
}

export function ToastContainer({ children }: ToastContainerProps) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  // Monotonic ids: deriving them from timers.current.size + Date.now() could
  // collide (e.g. two toasts in the same millisecond around a durationMs: 0
  // toast, which registers no timer).
  const nextId = useRef(0);

  const addToast = useCallback((variant: ToastVariant, message: string, options?: ToastOptions) => {
    const id = ++nextId.current;
    const duration = options?.durationMs ?? TOAST_DURATIONS[variant];
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (duration > 0) {
      timer = setTimeout(() => {
        timers.current.delete(timer as ReturnType<typeof setTimeout>);
        // Only update if the toast is still on screen — it may have been
        // dismissed or evicted in the meantime. Returning `prev` unchanged
        // lets React bail out without re-rendering.
        setToasts((prev) => (prev.some((t) => t.id === id) ? prev.filter((t) => t.id !== id) : prev));
      }, duration);
      timers.current.add(timer);
    }
    setToasts((prev) => {
      const updated = [
        ...prev,
        { id, variant, message, sticky: duration <= 0, actionLabel: options?.actionLabel, onAction: options?.onAction },
      ];
      // Evict the oldest *non-sticky* toasts past MAX_TOASTS. Sticky toasts
      // (durationMs: 0 — e.g. the version-update prompt) are never evicted:
      // losing an unseen prompt is worse than the count briefly exceeding
      // the cap. Deliberately free of side effects: state updaters must be
      // pure (React may invoke them twice under StrictMode), so an evicted
      // toast's timer is left running — it fires later, removes itself from
      // `timers`, and no-ops on the state via the id check above. Sticky
      // durationMs: 0 toasts have no timer.
      if (updated.length <= MAX_TOASTS) return updated;
      let toEvict = updated.length - MAX_TOASTS;
      return updated.filter((t) => {
        if (t.sticky || toEvict === 0) return true;
        toEvict -= 1;
        return false;
      });
    });
  }, []);

  const dismiss = useCallback((id: number) => {
    // Also side-effect-free: if the toast had a timer, it fires later and
    // no-ops (id no longer in the list). The idempotent timer callbacks make
    // dismissing/evicting safe without touching timers here.
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Clean up timers when component unmounts
  useEffect(() => {
    return () => {
      timers.current.forEach((t) => clearTimeout(t));
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      error: (message: string, options?: ToastOptions) => addToast("error", message, options),
      success: (message: string, options?: ToastOptions) => addToast("success", message, options),
      info: (message: string, options?: ToastOptions) => addToast("info", message, options),
      dismiss,
    }),
    [addToast, dismiss]
  );

  return (
    <ToastProvider value={api}>
      {/* Toast stack */}
      {toasts.length > 0 && (
        <div className="fixed right-4 top-4 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`flex items-center gap-3 rounded-lg px-4 py-3 shadow-lg ${variantStyles[toast.variant]}`}
              role="alert"
            >
              <span className="flex-1 text-sm">{toast.message}</span>
              {toast.actionLabel && (
                <button
                  type="button"
                  onClick={() => {
                    toast.onAction?.();
                    dismiss(toast.id);
                  }}
                  className="shrink-0 rounded-md bg-white/20 px-3 py-1 text-sm font-semibold hover:bg-white/30"
                >
                  {toast.actionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                className="shrink-0 text-current/70 hover:text-current"
                aria-label="Dismiss"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      {children}
    </ToastProvider>
  );
}
