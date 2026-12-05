import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface ActionItem {
  label: string;
  variant?: "secondary" | "danger";
  onClick: () => void;
  disabled?: boolean;
}

interface ActionsDropdownProps {
  /** Menu items. If empty or all disabled, the trigger is hidden. */
  items: ActionItem[];
  /** Disable the trigger button (and all items). */
  disabled?: boolean;
  /** Aria-label for the trigger button. */
  triggerTitle?: string;
  children?: ReactNode;
}

interface MenuPosition {
  top: number;
  right: number;
}

/**
 * Kebab-menu dropdown for secondary row actions.
 *
 * Keeps the most common actions (Edit, Manage) as visible buttons and
 * tucks less-frequent actions (Delete, Unapprove, Restore) behind a
 * three-dot menu.
 *
 * The menu is portaled to `document.body` and fixed-positioned so it
 * escapes `overflow` clipping from table/scroll wrappers. It always
 * opens below the trigger (the footer area has room, so no flip logic)
 * and `ResizeObserver` + capture-phase `scroll` listeners keep it glued
 * to the trigger through scrolling. At a z-index
 * below the sticky header, it tucks under it rather than covering it.
 */
export function ActionsDropdown({ items, disabled: propDisabled, triggerTitle = "More actions", children }: ActionsDropdownProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Hide trigger when there are no usable items
  const visibleItems = items.filter((item) => !item.disabled);
  const itemCount = visibleItems.length;

  /** Fixed viewport coordinates anchoring the menu just below the trigger. */
  const computePosition = useCallback((): MenuPosition | null => {
    const node = containerRef.current;
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { top: rect.bottom + 4, right: window.innerWidth - rect.right };
  }, []);

  // Close on click outside (menu lives in a portal, so check both nodes)
  useEffect(() => {
    if (!open) return;

    function handleOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    }

    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;

    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open]);

  // Re-measure on scroll and layout changes only. `scroll` listeners
  // don't bubble, but capture-phase listeners on document see scrolls
  // from any nested scroll container; the ResizeObserver covers reflows
  // of the trigger's own container.
  useEffect(() => {
    if (!open) return;

    function update() {
      const pos = computePosition();
      if (pos) {
        setPosition((prev) => (prev && prev.top === pos.top && prev.right === pos.right ? prev : pos));
      }
    }

    document.addEventListener("scroll", update, true);
    // jsdom has no ResizeObserver (same guard as Table.tsx).
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      observer = new ResizeObserver(update);
      observer.observe(containerRef.current);
    }
    window.addEventListener("resize", update);
    return () => {
      document.removeEventListener("scroll", update, true);
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [open, computePosition]);

  // Measure before the first paint once opened, so the menu never
  // renders one frame at the trigger's pre-open position.
  useLayoutEffect(() => {
    if (!open) return;
    const pos = computePosition();
    if (pos) {
      setPosition((prev) => (prev && prev.top === pos.top && prev.right === pos.right ? prev : pos));
    }
  }, [open, computePosition]);

  if (itemCount === 0) {
    return <>{children}</>;
  }

  // `position` is null until the layout effect measures after `open`
  // flips, so the menu mounts with correct coordinates on its first paint.
  function handleTriggerClick() {
    setOpen((prev) => !prev);
    setPosition(null);
  }

  function handleItemClick(item: ActionItem) {
    setOpen(false);
    setPosition(null);
    item.onClick();
  }

  return (
    <>
      {children}
      <div ref={containerRef} className="relative">
        <button
          type="button"
          aria-label={triggerTitle}
          aria-expanded={open}
          aria-haspopup="true"
          onClick={handleTriggerClick}
          disabled={!!propDisabled}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-btn-start/50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {/* Vertical ellipsis (kebab) icon */}
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <circle cx="8" cy="3" r="1.5" />
            <circle cx="8" cy="8" r="1.5" />
            <circle cx="8" cy="13" r="1.5" />
          </svg>
        </button>

        {open &&
          position &&
          createPortal(
            <div
              ref={menuRef}
              className="fixed z-40 min-w-[140px] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg"
              style={{ top: position.top, right: position.right }}
              role="menu"
            >
              {items.map((item, idx) => (
                <button
                  key={idx}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => handleItemClick(item)}
                  className={`flex w-full items-center px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                    item.variant === "danger" ? "text-red-600 hover:bg-red-50" : "text-gray-700 hover:bg-gray-50"
                  } ${idx === 0 ? "" : "border-t border-gray-100"}`}
                >
                  {item.label}
                </button>
              ))}
            </div>,
            document.body
          )}
      </div>
    </>
  );
}
