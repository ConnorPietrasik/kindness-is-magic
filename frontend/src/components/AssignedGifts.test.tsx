import { describe, expect, it } from "vitest";
import {
  ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH,
  ADMIN_ASSIGNED_GIFT_SORT_FIELDS,
  PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH,
  PURCHASER_ASSIGNED_GIFT_SORT_FIELDS,
  sanitizeAssignedGiftsView,
} from "./AssignedGifts";

describe("sanitizeAssignedGiftsView", () => {
  describe("sort whitelist (per instance)", () => {
    it("keeps a sort field in the instance's whitelist", () => {
      expect(
        sanitizeAssignedGiftsView({ sortField: "family_name" }, ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH)
          .sortField
      ).toBe("family_name");
      expect(
        sanitizeAssignedGiftsView(
          { sortField: "-person_given_name" },
          PURCHASER_ASSIGNED_GIFT_SORT_FIELDS,
          PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH
        ).sortField
      ).toBe("-person_given_name");
      // The shared endpoint takes sort=display_id; the purchaser one doesn't
      expect(
        sanitizeAssignedGiftsView({ sortField: "display_id" }, ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH).sortField
      ).toBe("display_id");
    });

    it("drops a sort field the instance's endpoint would silently ignore", () => {
      // family_name is sortable on the admin wishes list but not on the
      // purchaser list (PURCHASER_WISH_SORT_FIELDS) — it must not be sent.
      expect(
        sanitizeAssignedGiftsView({ sortField: "family_name" }, PURCHASER_ASSIGNED_GIFT_SORT_FIELDS, PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH)
          .sortField
      ).toBeUndefined();
      expect(
        sanitizeAssignedGiftsView({ sortField: "display_id" }, PURCHASER_ASSIGNED_GIFT_SORT_FIELDS, PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH)
          .sortField
      ).toBeUndefined();
      expect(
        sanitizeAssignedGiftsView(
          { sortField: "-assigned_to_name" },
          PURCHASER_ASSIGNED_GIFT_SORT_FIELDS,
          PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH
        ).sortField
      ).toBeUndefined();
      // family_verification_status has no column on the assigned pages, so it
      // is dropped from the admin sort too
      expect(
        sanitizeAssignedGiftsView(
          { sortField: "family_verification_status" },
          ADMIN_ASSIGNED_GIFT_SORT_FIELDS,
          ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH
        ).sortField
      ).toBeUndefined();
    });

    it("drops a sort field with a stale/unknown name", () => {
      expect(
        sanitizeAssignedGiftsView({ sortField: "bogus" }, ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH).sortField
      ).toBeUndefined();
    });
  });

  describe("filters", () => {
    it("clamps the purchased filter to known values", () => {
      expect(
        sanitizeAssignedGiftsView({ purchased: "true" }, ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH).purchased
      ).toBe("true");
      expect(
        sanitizeAssignedGiftsView({ purchased: "bogus" }, ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH).purchased
      ).toBeUndefined();
    });

    it("clamps the received filter to known values", () => {
      expect(
        sanitizeAssignedGiftsView({ received: "false" }, ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH).received
      ).toBe("false");
      expect(
        sanitizeAssignedGiftsView({ received: "bogus" }, ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH).received
      ).toBeUndefined();
    });

    it("keeps only known column-search keys (text + date _from/_to)", () => {
      const view = sanitizeAssignedGiftsView(
        {
          columnSearch: {
            description: "red",
            purchased_at_from: "2024-01-01",
            purchased_at_to: "2024-12-31",
            bogus: "x",
            purchased_at: "not-a-date-key",
          },
        },
        ADMIN_ASSIGNED_GIFT_SORT_FIELDS,
        ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH
      );
      expect(view.columnSearch).toEqual({
        description: "red",
        purchased_at_from: "2024-01-01",
        purchased_at_to: "2024-12-31",
      });
    });

    it("keys the assigned_to column's search under assigned_to_name", () => {
      const view = sanitizeAssignedGiftsView(
        { columnSearch: { assigned_to_name: "Sam", assigned_to: "stale-key" } },
        ADMIN_ASSIGNED_GIFT_SORT_FIELDS,
        ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH
      );
      expect(view.columnSearch).toEqual({ assigned_to_name: "Sam" });
    });

    it("drops column-search keys the instance's endpoint doesn't support", () => {
      // family PII search keys exist for the admin instance only — a
      // purchaser's persisted state (or a copy-pasted one) must not keep them
      const view = sanitizeAssignedGiftsView(
        {
          columnSearch: {
            family_name: "Tree",
            family_phone_number: "555",
            family_bio: "loves board games",
            person_role: "son",
          },
        },
        PURCHASER_ASSIGNED_GIFT_SORT_FIELDS,
        PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH
      );
      expect(view.columnSearch).toEqual({ family_bio: "loves board games", person_role: "son" });
    });

    it("keeps the display-ID filter for the admin instance only", () => {
      // Both pages share the component, but the purchaser endpoint has no
      // display_id param — a persisted value must not survive for it.
      const admin = sanitizeAssignedGiftsView(
        { columnSearch: { display_id: "3-2" } },
        ADMIN_ASSIGNED_GIFT_SORT_FIELDS,
        ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH
      );
      expect(admin.columnSearch).toEqual({ display_id: "3-2" });
      expect(
        sanitizeAssignedGiftsView(
          { columnSearch: { display_id: "3-2" } },
          PURCHASER_ASSIGNED_GIFT_SORT_FIELDS,
          PURCHASER_ASSIGNED_GIFT_COLUMN_SEARCH
        ).columnSearch
      ).toBeUndefined();
    });

    it("returns nothing for non-object input", () => {
      expect(sanitizeAssignedGiftsView("garbage", ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH)).toEqual({});
      expect(sanitizeAssignedGiftsView(null, ADMIN_ASSIGNED_GIFT_SORT_FIELDS, ADMIN_ASSIGNED_GIFT_COLUMN_SEARCH)).toEqual({});
    });
  });
});
