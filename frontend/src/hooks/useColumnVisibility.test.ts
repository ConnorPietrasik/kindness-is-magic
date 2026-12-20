import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useColumnVisibility } from "./useColumnVisibility";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("useColumnVisibility", () => {
  it("returns default visible columns when localStorage is empty", () => {
    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    expect(result.current.visibleColumns).toEqual(["name", "family_limit", "approval_status", "created_at"]);
  });

  it("restores columns from localStorage", () => {
    localStorage.setItem("kim:columns:adminReferrers", JSON.stringify(["name", "phone_number", "created_at"]));

    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    expect(result.current.visibleColumns).toEqual(["name", "phone_number", "created_at"]);
  });

  it("filters out invalid/stale keys from stored data", () => {
    localStorage.setItem("kim:columns:adminReferrers", JSON.stringify(["name", "nonexistent_field", "family_limit"]));

    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    expect(result.current.visibleColumns).toEqual(["name", "family_limit"]);
  });

  it("saves to localStorage on toggle", () => {
    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    act(() => {
      result.current.toggleColumn("phone_number");
    });

    expect(result.current.visibleColumns).toContain("phone_number");
    expect(localStorage.getItem("kim:columns:adminReferrers")).toBe(
      JSON.stringify(["name", "family_limit", "approval_status", "created_at", "phone_number"])
    );
  });

  it("removes column on toggle when already visible", () => {
    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    act(() => {
      result.current.toggleColumn("name");
    });

    expect(result.current.visibleColumns).not.toContain("name");
  });

  it("resolves COLUMN_FIELD_MAP aliases in apiColumns", () => {
    const { result } = renderHook(() => useColumnVisibility("adminUsers"));

    // linked_to resolves to referrer_name + family_name
    expect(result.current.apiColumns).toContain("referrer_name");
    expect(result.current.apiColumns).toContain("family_name");
    // linked_to resolves to the names AND the IDs — the cell links to the
    // referrer/family, so the IDs are needed even when those columns are hidden
    expect(result.current.apiColumns).toContain("referrer_id");
    expect(result.current.apiColumns).toContain("family_id");
  });

  it("always includes id in apiColumns for all resources", () => {
    const resources = ["adminReferrers", "adminFamilies", "adminPeople", "adminUsers", "adminWishes", "adminInvites"];

    for (const resource of resources) {
      const { result } = renderHook(() => useColumnVisibility(resource));
      expect(result.current.apiColumns).toContain("id");
    }
  });

  it("always includes wishes in apiColumns for adminPeople only", () => {
    const { result: peopleResult } = renderHook(() => useColumnVisibility("adminPeople"));
    expect(peopleResult.current.apiColumns).toContain("wishes");

    const { result: familiesResult } = renderHook(() => useColumnVisibility("adminFamilies"));
    expect(familiesResult.current.apiColumns).not.toContain("wishes");
  });

  it("always includes purchased_at in apiColumns for adminWishes only", () => {
    const { result: wishesResult } = renderHook(() => useColumnVisibility("adminWishes"));
    expect(wishesResult.current.apiColumns).toContain("purchased_at");

    const { result: familiesResult } = renderHook(() => useColumnVisibility("adminFamilies"));
    expect(familiesResult.current.apiColumns).not.toContain("purchased_at");
  });

  it("keeps purchased_at in adminWishes apiColumns when the column is hidden", () => {
    // Hidden by a saved view that dropped every purchase-tracking column
    localStorage.setItem("kim:columns:adminWishes", JSON.stringify(["display_id", "description"]));

    const { result } = renderHook(() => useColumnVisibility("adminWishes"));
    expect(result.current.visibleColumns).not.toContain("purchased_at");
    expect(result.current.apiColumns).toContain("purchased_at");
  });

  it("keeps printed_at in adminWishes and adminAssignedGifts apiColumns when the column is hidden", () => {
    // The row kebab's Mark printed / Mark unprinted item depends on the field
    localStorage.setItem("kim:columns:adminWishes", JSON.stringify(["display_id", "description"]));
    localStorage.setItem("kim:columns:adminAssignedGifts", JSON.stringify(["display_id", "description"]));

    const { result: wishesResult } = renderHook(() => useColumnVisibility("adminWishes"));
    expect(wishesResult.current.visibleColumns).not.toContain("printed_at");
    expect(wishesResult.current.apiColumns).toContain("printed_at");

    const { result: giftsResult } = renderHook(() => useColumnVisibility("adminAssignedGifts"));
    expect(giftsResult.current.visibleColumns).not.toContain("printed_at");
    expect(giftsResult.current.apiColumns).toContain("printed_at");
  });

  it("keeps received_at in adminWishes apiColumns when the column is hidden", () => {
    // The received-row highlight depends on the field
    localStorage.setItem("kim:columns:adminWishes", JSON.stringify(["display_id", "description"]));

    const { result } = renderHook(() => useColumnVisibility("adminWishes"));
    expect(result.current.visibleColumns).not.toContain("received_at");
    expect(result.current.apiColumns).toContain("received_at");
  });

  it("sends the nested family object (not family_id) for the sponsorships Family ID column", () => {
    localStorage.setItem("kim:columns:adminSponsorships", JSON.stringify(["family_id", "family_name"]));
    const { result } = renderHook(() => useColumnVisibility("adminSponsorships"));
    expect(result.current.visibleColumns).toEqual(["family_id", "family_name"]);
    expect(result.current.apiColumns).toContain("family");
    expect(result.current.apiColumns).not.toContain("family_id");
  });

  it("expands the legacy sponsorships 'family' column to Family ID + Family Name", () => {
    localStorage.setItem("kim:columns:adminSponsorships", JSON.stringify(["donor_name", "family", "commitment"]));
    const { result } = renderHook(() => useColumnVisibility("adminSponsorships"));
    expect(result.current.visibleColumns).toEqual(["donor_name", "family_id", "family_name", "commitment"]);
  });

  it("keeps the sponsorships action-gating timestamps in apiColumns when their columns are hidden", () => {
    // The Mark fulfilled button is gated on the payment and fulfillment
    // timestamps regardless of which columns the operator can see. The other
    // fields the row reads are required on AdminClaim, so the backend returns
    // them whatever `columns` says — only these two are optional.
    localStorage.setItem("kim:columns:adminSponsorships", JSON.stringify(["donor_name"]));

    const { result } = renderHook(() => useColumnVisibility("adminSponsorships"));
    expect(result.current.visibleColumns).toEqual(["donor_name"]);
    for (const field of ["paid_at", "fulfilled_at"]) {
      expect(result.current.apiColumns).toContain(field);
    }
  });

  it("resetToDefaults restores the default set", () => {
    localStorage.setItem("kim:columns:adminReferrers", JSON.stringify(["phone_number", "created_at"]));

    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));
    expect(result.current.visibleColumns).toEqual(["phone_number", "created_at"]);

    act(() => {
      result.current.resetToDefaults();
    });

    expect(result.current.visibleColumns).toEqual(["name", "family_limit", "approval_status", "created_at"]);
  });

  it("survives when storage access is blocked (defaults, no crash)", () => {
    const deny = () => {
      throw new Error("SecurityError: storage access denied");
    };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(window.localStorage, "getItem").mockImplementation(deny);
    const setItemSpy = vi.spyOn(window.localStorage, "setItem").mockImplementation(deny);

    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    // Read failure → defaults; the mount-time persist failure is swallowed with a warning
    expect(result.current.visibleColumns).toEqual(["name", "family_limit", "approval_status", "created_at"]);
    expect(setItemSpy).toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
  });

  it("handles malformed localStorage data gracefully", () => {
    localStorage.setItem("kim:columns:adminReferrers", "not valid json");

    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    expect(result.current.visibleColumns).toEqual(["name", "family_limit", "approval_status", "created_at"]);
  });

  it("exposes defs matching the column registry", () => {
    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    expect(result.current.defs).toHaveLength(9);
    expect(result.current.defs[0]).toEqual({ key: "name", label: "Name", visible: true });
  });

  it("setVisibleColumns updates state, persists and dispatches event", () => {
    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));
    const handler = vi.fn();
    window.addEventListener("kim:column-visibility-change", handler);

    act(() => {
      result.current.setVisibleColumns(["name", "phone_number"]);
    });

    expect(result.current.visibleColumns).toEqual(["name", "phone_number"]);
    expect(localStorage.getItem("kim:columns:adminReferrers")).toBe(JSON.stringify(["name", "phone_number"]));
    expect(handler).toHaveBeenCalledTimes(1);
    const callArg = handler.mock.calls[0]![0] as CustomEvent<{ resourceKey: string; columns: string[] }>;
    const detail = callArg.detail;
    expect(detail.resourceKey).toBe("adminReferrers");
    expect(detail.columns).toEqual(["name", "phone_number"]);

    window.removeEventListener("kim:column-visibility-change", handler);
  });

  it("syncs state when another instance dispatches a matching event", () => {
    // First instance (e.g. the page)
    const { result: pageResult } = renderHook(() => useColumnVisibility("adminReferrers"));
    expect(pageResult.current.visibleColumns).toEqual(["name", "family_limit", "approval_status", "created_at"]);

    // Simulate another instance (e.g. ColumnToggle) dispatching an event
    act(() => {
      window.dispatchEvent(
        new CustomEvent("kim:column-visibility-change", {
          detail: { resourceKey: "adminReferrers", columns: ["name", "phone_number"] },
        })
      );
    });

    expect(pageResult.current.visibleColumns).toEqual(["name", "phone_number"]);
  });

  it("ignores events for other resource keys", () => {
    const { result } = renderHook(() => useColumnVisibility("adminReferrers"));

    act(() => {
      window.dispatchEvent(
        new CustomEvent("kim:column-visibility-change", {
          detail: { resourceKey: "adminFamilies", columns: ["different", "columns"] },
        })
      );
    });

    expect(result.current.visibleColumns).toEqual(["name", "family_limit", "approval_status", "created_at"]);
  });
});
