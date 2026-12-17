/**
 * Column resize e2e coverage for the admin list tables.
 *
 * Verifies the full user loop for the per-column widths: drag a header's
 * right-edge splitter to resize, Alt+Left/Right on a focused header to step
 * the width, double-click the splitter to reset one column, confirm a resize
 * survives a reload (localStorage), and confirm the Table settings reset
 * restores every default width.
 *
 * Everything runs on the admin families table — the header row renders
 * regardless of rows, so no family data is needed and no cleanup is required.
 * Each test opens its own context (localStorage is per-context) and first
 * restores default column preferences via the Table settings reset (see
 * resetColumnsViaTableSettings) so its baseline widths hold no matter what
 * localStorage the storageState file carries.
 */
import { expect, test, type Page } from "@playwright/test";
import { resetColumnsViaTableSettings } from "../helpers/assertions";

const STORAGE_ADMIN = "storage/admin.json";

/**
 * The rendered width (px) of one `<col>` — the Table writes the effective
 * width into the colgroup, so this reads back exactly what the user sees
 * (slack only ever lands on the last column, never on a mid-table column).
 */
async function colWidth(page: Page, index: number): Promise<number> {
  return page
    .locator("colgroup col")
    .nth(index)
    .evaluate((el) => Number.parseFloat((el as HTMLElement).style.width));
}

/** The families page's Family Name resize splitter (the column after the fixed ID column). */
function familyNameHandle(page: Page) {
  // No `thead` prefix — this also feeds `filter({ has: … })`, whose inner
  // locator is re-rooted inside each candidate `th`.
  return page.locator("[data-resize-column='family_name']");
}

/** Drag the splitter by `dx` px from its current center. */
async function dragHandle(page: Page, dx: number) {
  // Raw mouse coordinates bypass Playwright's auto-scroll-into-view. A prior
  // action can leave the page scrolled — clicking "Reset" in the Table
  // settings popover scrolls it when the button sits below the fold — which
  // would put the header above the viewport and land the gesture on nothing.
  // Back to the top, where the header row sits clear of the sticky banner
  // (scrollIntoViewIfNeeded would tuck it under that banner instead).
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = await familyNameHandle(page).boundingBox();
  if (!box) throw new Error("resize handle has no bounding box");
  const startX = box.x + box.width / 2;
  const startY = box.y + box.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  // Step the move like a real hand so the drag produces the same run of
  // intermediate pointer positions a person would generate.
  await page.mouse.move(startX + dx, startY, { steps: 10 });
  await page.mouse.up();
}

/** Focus the Family Name header cell and resize it one keyboard step right. */
async function keyboardResizeRight(page: Page) {
  const header = page.locator("thead th").filter({ has: familyNameHandle(page) });
  await header.evaluate((el) => (el as HTMLElement).focus());
  await header.press("Alt+ArrowRight");
}

test.describe("Admin families — column resize", () => {
  test("dragging the splitter resizes the column and the width survives a reload", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    // Family Name is the third column — after the bulk-selection checkbox
    // column and the fixed ID column.
    const before = await colWidth(page, 2);
    await dragHandle(page, 60);
    await expect.poll(() => colWidth(page, 2)).toBe(before + 60);

    // The gesture commits on pointer release, so a reload keeps it.
    await page.reload({ waitUntil: "networkidle" });
    await expect.poll(() => colWidth(page, 2)).toBe(before + 60);

    await context.close();
  });

  test("Alt+ArrowRight on a focused header resizes in exact steps and persists", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const before = await colWidth(page, 2);
    await keyboardResizeRight(page);
    await expect.poll(() => colWidth(page, 2)).toBe(before + 20);

    // Keyboard resizes persist on the hook's debounce — wait for the write
    // before reloading so the reload can't race it away.
    await page.waitForFunction(() => localStorage.getItem("kim:columnWidths:adminFamilies") !== null);
    await page.reload({ waitUntil: "networkidle" });
    await expect.poll(() => colWidth(page, 2)).toBe(before + 20);

    await context.close();
  });

  test("double-clicking the splitter resets just that column", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const before = await colWidth(page, 2);
    await dragHandle(page, 60);
    await expect.poll(() => colWidth(page, 2)).toBe(before + 60);

    await familyNameHandle(page).dblclick();
    await expect.poll(() => colWidth(page, 2)).toBe(before);

    await context.close();
  });

  test("the Table settings reset restores every default width", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const before = await colWidth(page, 2);
    await dragHandle(page, 60);
    await expect.poll(() => colWidth(page, 2)).toBe(before + 60);

    // The popover counts resized columns, then Reset clears them all.
    await page.getByRole("button", { name: "Table settings" }).click();
    await expect(page.getByText("1 resized")).toBeVisible();
    await page.getByRole("button", { name: "Reset", exact: true }).click();

    await expect.poll(() => colWidth(page, 2)).toBe(before);
    // Nothing left to restore → the store is removed, not written as "{}".
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("kim:columnWidths:adminFamilies")))
      .toBeNull();

    await context.close();
  });
});
