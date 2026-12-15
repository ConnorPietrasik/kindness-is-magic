/**
 * Table settings popover geometry on phone-width viewports.
 *
 * The panel is a fixed 15rem popover right-anchored to its trigger. Leftward
 * overflow is unreachable in LTR — it isn't scrollable, it's simply gone — so a
 * trigger sitting near the left edge of the viewport pushes the panel's column
 * checkboxes off screen. On a 320px phone the toolbar's control cluster wraps,
 * and unless the wrapped lines stay flush right the trigger lands mid-screen
 * and the panel hangs off the left edge.
 *
 * These specs assert the invariant rather than the mechanism: the panel must be
 * fully inside the viewport horizontally.
 *
 * Data: none created — the panel and the toolbar render regardless of rows.
 */
import { expect, test } from "@playwright/test";

const STORAGE_ADMIN = "storage/admin.json";

/**
 * /admin/families and /admin/people carry the widest control clusters, so they
 * are the first pages to wrap the trigger onto its own line.
 */
const CASES = [
  { path: "/admin/families", width: 320 },
  { path: "/admin/families", width: 375 },
  { path: "/admin/people", width: 320 },
];

test.describe("Table settings menu — narrow viewports", () => {
  for (const { path, width } of CASES) {
    test(`the column list stays inside the viewport on ${path} at ${width}px`, async ({ browser }) => {
      const context = await browser.newContext({ storageState: STORAGE_ADMIN });
      const page = await context.newPage();
      await page.setViewportSize({ width, height: 800 });
      await page.goto(path);
      await page.waitForLoadState("networkidle");

      await page.getByRole("button", { name: "Table settings" }).click();

      const menu = page.getByTestId("table-settings-menu");
      await expect(menu).toBeVisible();
      const box = await menu.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);

      await context.close();
    });
  }
});
