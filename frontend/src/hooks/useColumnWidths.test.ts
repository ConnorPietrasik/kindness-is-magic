import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { COLUMNS, DEFAULT_COLUMN_WIDTHS } from "../types/columns";
import {
  clampColumnWidth,
  columnLabels,
  DEFAULT_COLUMN_WIDTH,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  sanitizeWidths,
  useColumnWidths,
} from "./useColumnWidths";

const KEY = "kim:columnWidths:adminWishes";
/** A column whose registry default is 230 px, and one with no registry entry. */
const WIDE = "description";
const UNKNOWN = "not_a_column";

beforeEach(() => localStorage.clear());

describe("useColumnWidths", () => {
  it("starts from registry defaults", () => {
    const { result } = renderHook(() => useColumnWidths("adminWishes"));
    expect(result.current.widthFor(WIDE)).toBe(DEFAULT_COLUMN_WIDTHS[WIDE]);
    expect(result.current.customWidthCount).toBe(0);
    expect(result.current.widthFor(UNKNOWN)).toBe(DEFAULT_COLUMN_WIDTH);
  });

  it("stores an override and reports it as a custom width", () => {
    const { result } = renderHook(() => useColumnWidths("adminWishes"));

    act(() => result.current.setWidth(WIDE, 400));

    expect(result.current.widthFor(WIDE)).toBe(400);
    expect(result.current.customWidthCount).toBe(1);
    // The write is debounced (a drag fires one setWidth per frame) — nothing
    // reaches localStorage until the debounce or an explicit commit.
    expect(localStorage.getItem(KEY)).toBeNull();

    act(() => result.current.commitWidths());

    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({ [WIDE]: 400 });
  });

  it("coalesces a whole resize gesture into one write", () => {
    const { result } = renderHook(() => useColumnWidths("adminWishes"));

    // What a pointer drag looks like: many frames, then a commit on release.
    act(() => {
      result.current.setWidth(WIDE, 300);
      result.current.setWidth(WIDE, 350);
      result.current.setWidth(WIDE, 410);
    });
    expect(localStorage.getItem(KEY)).toBeNull();

    act(() => result.current.commitWidths());

    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({ [WIDE]: 410 });
  });

  it("clamps a drag to the legal range", () => {
    const { result } = renderHook(() => useColumnWidths("adminWishes"));

    act(() => result.current.setWidth(WIDE, 5));
    expect(result.current.widthFor(WIDE)).toBe(MIN_COLUMN_WIDTH);

    act(() => result.current.setWidth(WIDE, 99_999));
    expect(result.current.widthFor(WIDE)).toBe(MAX_COLUMN_WIDTH);
  });

  it("drops the override when a column is dragged back to its default", () => {
    const { result } = renderHook(() => useColumnWidths("adminWishes"));
    const defaults = DEFAULT_COLUMN_WIDTHS[WIDE]!;

    act(() => result.current.setWidth(WIDE, 400));
    act(() => result.current.setWidth(WIDE, defaults));

    expect(result.current.widthFor(WIDE)).toBe(defaults);
    expect(result.current.customWidthCount).toBe(0);
    // No overrides left → nothing stored (not even "{}"), even once the
    // debounced write flushes
    act(() => result.current.commitWidths());
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("restores defaults on reset", () => {
    const { result } = renderHook(() => useColumnWidths("adminWishes"));
    act(() => result.current.setWidth(WIDE, 400));

    act(() => result.current.resetWidths());

    expect(result.current.widthFor(WIDE)).toBe(DEFAULT_COLUMN_WIDTHS[WIDE]);
    expect(result.current.customWidthCount).toBe(0);
    // Reset is a discrete action, not a drag — it persists immediately
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("keeps a second instance of the same resource in sync", () => {
    const first = renderHook(() => useColumnWidths("adminWishes"));
    const second = renderHook(() => useColumnWidths("adminWishes"));

    act(() => first.result.current.setWidth(WIDE, 500));

    expect(second.result.current.widthFor(WIDE)).toBe(500);
  });

  it("keeps per-page views of the same column set independent", () => {
    // adminReferrerFamilies is the referrer-families page's own view of the
    // families columns — resizing it must not touch the main families page
    const main = renderHook(() => useColumnWidths("adminFamilies"));
    const perPage = renderHook(() => useColumnWidths("adminReferrerFamilies"));

    // Same column set → same registry defaults
    expect(perPage.result.current.widthFor("family_name")).toBe(DEFAULT_COLUMN_WIDTHS.family_name);

    act(() => perPage.result.current.setWidth("family_name", 300));
    act(() => perPage.result.current.commitWidths());

    expect(main.result.current.widthFor("family_name")).toBe(DEFAULT_COLUMN_WIDTHS.family_name);
    // The untouched main page never got stamped into localStorage
    expect(localStorage.getItem("kim:columnWidths:adminFamilies")).toBeNull();
    expect(JSON.parse(localStorage.getItem("kim:columnWidths:adminReferrerFamilies") ?? "{}")).toEqual({ family_name: 300 });
  });

  it("keeps a second instance of the same page's store in sync", () => {
    const first = renderHook(() => useColumnWidths("adminFamilyPeople"));
    const second = renderHook(() => useColumnWidths("adminFamilyPeople"));

    act(() => first.result.current.setWidth("given_name", 300));

    expect(second.result.current.widthFor("given_name")).toBe(300);
  });

  it("leaves other resources alone", () => {
    const wishes = renderHook(() => useColumnWidths("adminWishes"));
    const families = renderHook(() => useColumnWidths("adminFamilies"));

    act(() => wishes.result.current.setWidth(WIDE, 500));

    expect(families.result.current.widthFor("family_name")).toBe(DEFAULT_COLUMN_WIDTHS.family_name);
    expect(localStorage.getItem("kim:columnWidths:adminFamilies")).toBeNull();
  });

  it("hands DraggableTh the current width and the resize pair", () => {
    const { result } = renderHook(() => useColumnWidths("adminWishes"));
    const props = result.current.resizeProps(WIDE, "Description");

    expect(props).toMatchObject({
      resizeKey: WIDE,
      resizeWidth: DEFAULT_COLUMN_WIDTHS[WIDE],
      resizeLabel: "Description",
    });
    expect(typeof props.onResize).toBe("function");
    expect(typeof props.onResizeReset).toBe("function");
    expect(typeof props.onResizeCommit).toBe("function");
  });

  describe("static widths (columns outside the registry)", () => {
    const STATIC = { actions: 300 };

    it("uses the static default for unknown-to-the-registry keys", () => {
      const { result } = renderHook(() => useColumnWidths("adminWishes", STATIC));
      expect(result.current.widthFor("actions")).toBe(300);
      // Still falls back for keys with neither a registry entry nor a static default
      expect(result.current.widthFor(UNKNOWN)).toBe(DEFAULT_COLUMN_WIDTH);
    });

    it("persists and reloads an override for a static column", () => {
      const { result } = renderHook(() => useColumnWidths("adminWishes", STATIC));

      act(() => result.current.setWidth("actions", 380));
      act(() => result.current.commitWidths());

      expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toEqual({ actions: 380 });

      // A fresh mount (reload) keeps the override — the static default is
      // part of the sanitize defaults, so the stored entry survives.
      const remounted = renderHook(() => useColumnWidths("adminWishes", STATIC));
      expect(remounted.result.current.widthFor("actions")).toBe(380);
    });

    it("drops a static override dragged back to its default", () => {
      const { result } = renderHook(() => useColumnWidths("adminWishes", STATIC));

      act(() => result.current.setWidth("actions", 380));
      act(() => result.current.setWidth("actions", STATIC.actions!));

      expect(result.current.widthFor("actions")).toBe(300);
      expect(result.current.customWidthCount).toBe(0);
    });
  });
});

describe("clampColumnWidth", () => {
  it("rounds and bounds a width", () => {
    expect(clampColumnWidth(199.6)).toBe(200);
    expect(clampColumnWidth(-500)).toBe(MIN_COLUMN_WIDTH);
    expect(clampColumnWidth(MAX_COLUMN_WIDTH + 10_000)).toBe(MAX_COLUMN_WIDTH);
    expect(clampColumnWidth(Number.POSITIVE_INFINITY)).toBe(DEFAULT_COLUMN_WIDTH);
    expect(clampColumnWidth(Number.NaN)).toBe(DEFAULT_COLUMN_WIDTH);
  });
});

describe("sanitizeWidths", () => {
  const defaults = { subject: 230, sent_at: 150 };

  it("keeps known numeric overrides only", () => {
    expect(sanitizeWidths({ subject: 300, sent_at: 150, ghost: 400 }, defaults)).toEqual({ subject: 300 });
  });

  it("ignores anything malformed", () => {
    expect(sanitizeWidths(null, defaults)).toEqual({});
    expect(sanitizeWidths([], defaults)).toEqual({});
    expect(sanitizeWidths("300", defaults)).toEqual({});
    expect(sanitizeWidths({ subject: "wide" }, defaults)).toEqual({});
  });
});

describe("columnLabels", () => {
  it("maps keys to the labels users see", () => {
    expect(columnLabels(COLUMNS.adminFamilies!).family_name).toBe("Family Name");
  });
});
