/** Admin Assigned Gifts — dashboard tile, admin-scoped wish list, mark purchased (single + batch). */
import { test, expect } from "@playwright/test";
import {
  batchAssignWishesViaApi,
  createIsolatedFamilyScenario,
  createPersonViaApi,
  deleteFamilyViaApi,
  deleteReferrerViaApi,
  deleteUserViaApi,
  listUsersViaApi,
  listWishesViaApi,
  loginViaApi,
} from "../helpers/api";
import { cellUnder, formatDay, giftHeaders, resetColumnsViaTableSettings } from "../helpers/assertions";
import { getAdminEmail } from "../helpers/env";

const SUFFIX = Math.random().toString(36).slice(2, 8);
const WISH_DESC = `Admin gifts e2e wish ${SUFFIX}`;
const FUN_WISH_DESC = `Admin gifts e2e fun wish ${SUFFIX}`;
const BATCH_WISH_DESC = `Admin batch e2e wish ${SUFFIX}`;
const BATCH_FUN_WISH_DESC = `Admin batch e2e fun wish ${SUFFIX}`;
const DATE_WISH_DESC = `Admin date e2e wish ${SUFFIX}`;
const DATE_FUN_WISH_DESC = `Admin date e2e fun wish ${SUFFIX}`;

// Explicit purchase day for the dated person's wish (setup only).
// Fixed — it can't collide with the mark tests' 2026-02/2026-03 days
// regardless of the host timezone.
const DATE_PURCHASED_AT = "2026-01-15";

// Purchase days for the date picker (input type="date" values)
const SINGLE_MARK_DATE = "2026-02-25";
const BATCH_MARK_DATE = "2026-03-10";

// Received day for the batch-mark-received test — back-dated through the
// dialog's picker to prove the entered day (not the today default) is sent.
const RECEIVED_AT = "2026-04-18";

/** "YYYY-MM-DD" offset by N days (UTC). */
function plusDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

const STORAGE_ADMIN = "storage/admin.json";

// Sortable headers carry the idle ⇅ arrow glyph in their text.
const DEFAULT_GIFT_HEADERS = ["ID⇅", "Person⇅", "Family⇅", "Type⇅", "Description⇅", "Size⇅", "Color⇅", "Purchased⇅"];

/**
 * Header cell by its visible text prefix — the th's accessible name is composed
 * from the inner sort button / filter input aria-labels, so
 * getByRole("columnheader", { name: … }) is not a reliable locator here.
 * Sortable headers carry the idle ⇅ arrow glyph in their text, so match a
 * prefix, not the full label.
 */
const headerCell = (page: import("@playwright/test").Page, label: string) =>
  giftHeaders(page).filter({ hasText: new RegExp(`^${label}`) });

/** Row's top edge, matched by its text — the y coordinate sort assertions compare. */
const rowY = (page: import("@playwright/test").Page, text: string) =>
  page
    .getByRole("row")
    .filter({ hasText: text })
    .first()
    .boundingBox()
    .then((box) => box!.y);

const state: {
  referrerId?: number;
  familyId?: number;
  adminUserId?: number;
  wishId?: number;
  dateWishId?: number;
  referrerUserId?: number;
} = {};

test.describe.serial("Admin Assigned Gifts", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    // The seeded admin is the account behind storage/admin.json
    const users = await listUsersViaApi(api, "admin");
    const admin = users.users.find((u) => u.email === getAdminEmail());
    if (!admin) throw new Error("seeded admin user not found");
    state.adminUserId = admin.id;

    const scenario = await createIsolatedFamilyScenario(api, SUFFIX, {
      personWish: WISH_DESC,
      personFunWish: FUN_WISH_DESC,
    });
    state.referrerId = scenario.referrerId;
    state.referrerUserId = scenario.referrerUserId;
    state.familyId = scenario.familyId;

    // Second person — the batch test's third row. Children must have one
    // practical AND one fun wish, so both are created (only the practical is
    // targeted by the test).
    await createPersonViaApi(api, scenario.familyId, {
      givenName: `Sibling ${SUFFIX}`,
      role: "daughter",
      age: 9,
      wish: BATCH_WISH_DESC,
      funWish: BATCH_FUN_WISH_DESC,
    });

    // Third person — the date-range test's purchased row. Its purchase
    // day is set via the API below (a fixed explicit day), so the test
    // doesn't depend on the mark tests' picker values.
    await createPersonViaApi(api, scenario.familyId, {
      givenName: `Dated ${SUFFIX}`,
      role: "daughter",
      age: 10,
      wish: DATE_WISH_DESC,
      funWish: DATE_FUN_WISH_DESC,
    });

    // Assign all of the family's person wishes to the seeded admin
    const wishes = await listWishesViaApi(api, { familyId: scenario.familyId });
    const personWishes = wishes.wishes.filter((w) => w.type !== "family");
    const personWish = personWishes.find((w) => w.description === WISH_DESC);
    if (!personWish) throw new Error("person practical wish not found");
    state.wishId = personWish.id;
    if (personWishes.length < 6) throw new Error("expected six person wishes for the spreadsheet tests");
    await batchAssignWishesViaApi(api, personWishes.map((w) => w.id), admin.id);

    // Mark the dated person's practical wish purchased on the fixed day
    // the date-range test filters on.
    const dateWish = personWishes.find((w) => w.description === DATE_WISH_DESC);
    if (!dateWish) throw new Error("dated person's practical wish not found");
    state.dateWishId = dateWish.id;
    const dateMarkResp = await api.post(`/api/admin/wishes/${dateWish.id}/mark-purchased`, {
      data: { purchased_at: DATE_PURCHASED_AT },
    });
    if (!dateMarkResp.ok()) {
      const body = await dateMarkResp.text();
      throw new Error(`date wish mark-purchased setup failed (${dateMarkResp.status()}): ${body}`);
    }

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    if (state.familyId) {
      await deleteFamilyViaApi(authed, state.familyId);
    }
    if (state.referrerUserId) {
      await deleteUserViaApi(authed, state.referrerUserId);
    }
    if (state.referrerId) {
      await deleteReferrerViaApi(authed, state.referrerId);
    }
    await authed.dispose();
  });

  test("dashboard shows the My Assigned Gifts tile", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/dashboard");
    const tile = page.getByRole("link", { name: /My Assigned Gifts/ });
    await expect(tile).toBeVisible({ timeout: 10_000 });
    await expect(tile).toHaveAttribute("href", "/admin/assigned-gifts");

    await context.close();
  });

  test("tile opens the scoped list, wish marks as purchased, filter follows", async ({ browser }) => {
    if (!state.adminUserId || !state.wishId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    // Navigate through the dashboard tile — the UI is the path
    await page.goto("/dashboard");
    await page.getByRole("link", { name: /My Assigned Gifts/ }).click();
    await expect(page).toHaveURL(/\/admin\/assigned-gifts/);
    await expect(page.getByRole("heading", { name: "My Assigned Gifts" })).toBeVisible();

    // The wish assigned to this admin is listed
    const ourRow = page.getByRole("row").filter({ hasText: WISH_DESC });
    await expect(ourRow).toBeVisible({ timeout: 10_000 });

    // Mark it purchased through the dialog — with a custom purchase date
    // (the picker defaults to today; fill overrides it)
    await ourRow.getByRole("button", { name: "Mark purchased" }).click();
    await expect(page.getByText(/Mark wish for/)).toBeVisible({ timeout: 10_000 });
    const dialog = page.getByRole("dialog");
    // exact — "Purchased" is a substring of "Purchased filter" / "Purchased Where"
    await dialog.getByLabel("Purchased", { exact: true }).fill(SINGLE_MARK_DATE);
    await dialog.getByLabel("Purchased Where").fill("E2E Admin Store");
    await dialog.getByRole("button", { name: "Mark purchased" }).click();

    // Success toast, then the row shows the purchased checkmark with the
    // chosen date
    await expect(page.getByText("Wish marked as purchased")).toBeVisible({ timeout: 10_000 });
    await expect(ourRow.getByText(formatDay(SINGLE_MARK_DATE))).toContainText("✓", { timeout: 10_000 });

    // Filter: still visible under "Purchased", gone under "Unpurchased"
    const statusSelect = page.getByLabel("Purchased filter");
    await statusSelect.selectOption({ label: "Purchased" });
    await expect(ourRow).toBeVisible();
    await statusSelect.selectOption({ label: "Unpurchased" });
    await expect(ourRow).toBeHidden({ timeout: 10_000 });

    await context.close();
  });

  test("batch mark purchases multiple wishes with a shared location", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await expect(page.getByRole("heading", { name: "My Assigned Gifts" })).toBeVisible({ timeout: 10_000 });

    // The fun wish and the second person's wish — the practical wish is owned
    // by the single-mark test, so the two never touch the same row
    const funRow = page.getByRole("row").filter({ hasText: FUN_WISH_DESC });
    const batchRow = page.getByRole("row").filter({ hasText: BATCH_WISH_DESC });
    await expect(funRow).toBeVisible({ timeout: 10_000 });
    await expect(batchRow).toBeVisible();

    await funRow.getByRole("checkbox").check();
    await batchRow.getByRole("checkbox").check();

    // Batch mark with a shared location and a shared custom date
    await page.getByRole("button", { name: "Mark purchased (2)" }).click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 10_000 });
    const batchDialog = page.getByRole("dialog");
    // exact — "Purchased" is a substring of "Purchased filter" / "Purchased Where"
    await batchDialog.getByLabel("Purchased", { exact: true }).fill(BATCH_MARK_DATE);
    await batchDialog.getByLabel("Purchased Where").fill("E2E Batch Store");
    await batchDialog.getByRole("button", { name: "Mark purchased" }).click();

    // Success toast
    await expect(page.getByText("2 wishes marked as purchased")).toBeVisible({ timeout: 10_000 });

    // Status filter follows: both rows now show the purchased checkmark with
    // the shared date
    const statusSelect = page.getByLabel("Purchased filter");
    await statusSelect.selectOption({ label: "Purchased" });
    await expect(funRow.getByText(formatDay(BATCH_MARK_DATE))).toContainText("✓", { timeout: 10_000 });
    await expect(batchRow.getByText(formatDay(BATCH_MARK_DATE))).toContainText("✓");

    // ...and both are gone under "Unpurchased"
    await statusSelect.selectOption({ label: "Unpurchased" });
    await expect(funRow).toBeHidden({ timeout: 10_000 });
    await expect(batchRow).toBeHidden();

    await context.close();
  });

  test("batch mark purchased confirms before clearing a received date", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await expect(page.getByRole("heading", { name: "My Assigned Gifts" })).toBeVisible({ timeout: 10_000 });
    // Header-touching test: start from the default column layout regardless of
    // what the storage state carries over
    await resetColumnsViaTableSettings(page);

    // The previous test bought this row; it carries no received date yet
    const funRow = page.getByRole("row").filter({ hasText: FUN_WISH_DESC });
    await expect(funRow).toBeVisible({ timeout: 10_000 });

    // Setup through the UI: give the row a received date to lose
    await funRow.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Mark received (1)" }).click();
    const receivedDialog = page.getByRole("dialog");
    await expect(receivedDialog).toBeVisible({ timeout: 10_000 });
    await receivedDialog.getByLabel("Received At", { exact: true }).fill(RECEIVED_AT);
    await receivedDialog.getByRole("button", { name: "Mark received", exact: true }).click();
    await expect(page.getByText("1 wish marked as received")).toBeVisible({ timeout: 10_000 });

    // Read the date off the cell to clear it later — reveal the hidden column
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Received At", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(headerCell(page, "Received At")).toBeVisible({ timeout: 10_000 });
    await expect(await cellUnder(page, funRow, "Received At")).toContainText(formatDay(RECEIVED_AT), { timeout: 10_000 });

    // Now mark it purchased. The form's Received At picker opens empty — the
    // clear sentinel — so the submit confirms before wiping that date. The
    // purchase date stays on the shared batch day so the date-range test's
    // window is untouched.
    await funRow.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Mark purchased (1)" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await expect(dialog).toContainText("Left empty, this clears the received date off 1 selected wish.");
    await dialog.getByLabel("Purchased", { exact: true }).fill(BATCH_MARK_DATE);
    await dialog.getByLabel("Purchased Where").fill("E2E Gate Store");
    await dialog.getByRole("button", { name: "Mark purchased", exact: true }).click();

    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toBeVisible({ timeout: 10_000 });
    await expect(confirm).toContainText("Mark 1 wish as purchased?");
    await expect(confirm).toContainText("1 of them already have a received date");
    await confirm.getByRole("button", { name: "Yes, mark purchased" }).click();

    await expect(page.getByText("1 wish marked as purchased")).toBeVisible({ timeout: 10_000 });
    await expect(dialog).toBeHidden({ timeout: 10_000 });

    // The cell is the proof: the received date is gone, the purchase survived
    await expect(await cellUnder(page, funRow, "Received At")).toHaveText("—", { timeout: 10_000 });
    await expect(await cellUnder(page, funRow, "Purchased")).toContainText(formatDay(BATCH_MARK_DATE));

    await context.close();
  });

  test("batch marks selected wishes received, leaving the purchase fields alone", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "My Assigned Gifts" })).toBeVisible({ timeout: 10_000 });
    // Header-touching test: start from the default column layout regardless of
    // what the storage state carries over
    await resetColumnsViaTableSettings(page);

    const batchFunRow = page.getByRole("row").filter({ hasText: BATCH_FUN_WISH_DESC });
    const dateFunRow = page.getByRole("row").filter({ hasText: DATE_FUN_WISH_DESC });
    await expect(batchFunRow).toBeVisible({ timeout: 10_000 });

    await batchFunRow.getByRole("checkbox").check();
    await dateFunRow.getByRole("checkbox").check();

    await page.getByRole("button", { name: "Mark received (2)" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    // Prefilled with today; back-date it so the assertion proves the entered
    // day is what reaches the server
    await dialog.getByLabel("Received At", { exact: true }).fill(RECEIVED_AT);
    await dialog.getByRole("button", { name: "Mark received" }).click();

    await expect(page.getByText("2 wishes marked as received")).toBeVisible({ timeout: 10_000 });

    // The Received At column is hidden by default — reveal it to read the date
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Received At", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(headerCell(page, "Received At")).toBeVisible({ timeout: 10_000 });

    const receivedDay = formatDay(RECEIVED_AT);
    await expect(await cellUnder(page, batchFunRow, "Received At")).toContainText(receivedDay, { timeout: 10_000 });
    await expect(await cellUnder(page, dateFunRow, "Received At")).toContainText(receivedDay);

    // Received is its own field: neither row picked up a purchase date
    await expect(await cellUnder(page, batchFunRow, "Purchased")).toHaveText("—");
    await expect(await cellUnder(page, dateFunRow, "Purchased")).toHaveText("—");

    await context.close();
  });

  /* ── Spreadsheet columns: per-column filters, date range, sort, reorder ── */

  test("per-column text filter narrows the table", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const ourRow = page.getByRole("row").filter({ hasText: WISH_DESC });
    const funRow = page.getByRole("row").filter({ hasText: FUN_WISH_DESC });
    await expect(ourRow).toBeVisible({ timeout: 10_000 });

    // The Description column's filter input narrows to the matching row
    // (1s debounce — the hidden assertion waits through it)
    await page.getByLabel("Filter by Description").fill(WISH_DESC);
    await expect(ourRow).toBeVisible();
    await expect(funRow).toBeHidden({ timeout: 10_000 });

    // The Family column's filter (admin page only) ANDs on top — the family
    // name carries the unique run suffix
    await page.getByLabel("Filter by Family").fill(SUFFIX);
    await expect(ourRow).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("the ID column filters by display-ID prefix", async ({ browser }) => {
    if (!state.adminUserId || !state.referrerId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const ourRow = page.getByRole("row").filter({ hasText: WISH_DESC });
    const funRow = page.getByRole("row").filter({ hasText: FUN_WISH_DESC });
    const siblingRow = page.getByRole("row").filter({ hasText: BATCH_WISH_DESC });
    await expect(ourRow).toBeVisible({ timeout: 10_000 });

    // The isolated family gives the IDs: the scenario's referrer has one
    // verified family, and the scenario person is its first child. The full
    // ID (fun → "B") leaves that one wish — the anchored match keeps the
    // family's other rows out.
    await page.getByLabel("Filter by ID").fill(`${state.referrerId}-1-1B`);
    await expect(funRow).toBeVisible({ timeout: 10_000 });
    await expect(ourRow).toBeHidden();
    await expect(siblingRow).toBeHidden();

    // One segment shorter: the first child's two wishes
    await page.getByLabel("Filter by ID").fill(`${state.referrerId}-1-1`);
    await expect(funRow).toBeVisible({ timeout: 10_000 });
    await expect(ourRow).toBeVisible();
    await expect(siblingRow).toBeHidden();

    // Cleared, every row is back
    await page.getByLabel("Filter by ID").fill("");
    await expect(siblingRow).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("new context columns render, and the Age column filters and sorts", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    // Reveal new columns via Table settings (they default to hidden)
    const newLabels = ["Role", "Age", "Referrer", "Pickup Window", "Created"];
    await page.getByRole("button", { name: "Table settings" }).click();
    for (const label of newLabels) {
      await page.getByLabel(label, { exact: true }).check();
    }
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    for (const label of newLabels) {
      await expect(headerCell(page, label)).toBeVisible({ timeout: 10_000 });
    }

    // Cells render from the list fields (scenario: the first person is a
    // 7-year-old son referred by `E2E Ref <suffix>`)
    const ourRow = page.getByRole("row").filter({ hasText: WISH_DESC });
    const batchRow = page.getByRole("row").filter({ hasText: BATCH_WISH_DESC });
    await expect(ourRow.getByText("Son", { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(ourRow.getByText(`E2E Ref ${SUFFIX}`, { exact: true })).toBeVisible();

    // Age header sort: asc puts the age-7 person first, desc last
    const ageSort = page.getByRole("button", { name: "Sort by Age" });
    await ageSort.click();
    await expect(ageSort).toContainText("↑");
    await expect.poll(async () => (await rowY(page, WISH_DESC)) < (await rowY(page, BATCH_WISH_DESC))).toBe(true);
    await ageSort.click();
    await expect(ageSort).toContainText("↓");
    await expect.poll(async () => (await rowY(page, BATCH_WISH_DESC)) < (await rowY(page, WISH_DESC))).toBe(true);
    await ageSort.click(); // clear — the filter below starts from the default order

    // Age per-column filter (exact whole-value): the age-7 person's row
    // stays, the age-9 and age-10 rows drop
    await page.getByLabel("Filter by Age").fill("7");
    await expect(ourRow).toBeVisible({ timeout: 10_000 });
    await expect(batchRow).toBeHidden();
    await expect(page.getByRole("row").filter({ hasText: DATE_WISH_DESC })).toBeHidden();

    await context.close();
  });

  test("purchased_at date range narrows the table", async ({ browser }) => {
    if (!state.dateWishId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const dateRow = page.getByRole("row").filter({ hasText: DATE_WISH_DESC });
    const ourRow = page.getByRole("row").filter({ hasText: WISH_DESC });
    const batchRow = page.getByRole("row").filter({ hasText: BATCH_WISH_DESC });
    await expect(dateRow).toBeVisible({ timeout: 10_000 });

    // One-day window on the API-set purchase day: only the dated row stays —
    // the mark tests bought the others on 2026-02/2026-03 days.
    // The empty from/to boxes collapse to the calendar icon; picking a day
    // expands the box to show the date.
    const purchasedDay = DATE_PURCHASED_AT;
    const fromInput = page.getByLabel("Purchased from");
    const toInput = page.getByLabel("Purchased to");
    const emptyWidth = (await fromInput.boundingBox())!.width;
    expect(emptyWidth).toBeLessThan(48);
    await fromInput.fill(purchasedDay);
    expect((await fromInput.boundingBox())!.width).toBeGreaterThan(emptyWidth);
    await toInput.fill(purchasedDay);
    await expect(dateRow).toBeVisible();
    await expect(ourRow).toBeHidden({ timeout: 10_000 });
    await expect(batchRow).toBeHidden();

    // A one-day window starting the day after the purchase: the dated row
    // drops out (the range is inclusive on both ends)
    const nextDay = plusDays(purchasedDay, 1);
    await page.getByLabel("Purchased from").fill(nextDay);
    await page.getByLabel("Purchased to").fill(nextDay);
    await expect(dateRow).toBeHidden({ timeout: 10_000 });

    await context.close();
  });

  test("header click cycles sort asc → desc → clear", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const sortBtn = page.getByRole("button", { name: "Sort by Description" });

    // "Admin batch e2e wish …" sorts before "Admin gifts e2e wish …"
    await sortBtn.click();
    await expect(sortBtn).toContainText("↑");
    await expect.poll(async () => (await rowY(page, BATCH_WISH_DESC)) < (await rowY(page, WISH_DESC))).toBe(true);

    // Descending reverses the two rows
    await sortBtn.click();
    await expect(sortBtn).toContainText("↓");
    await expect.poll(async () => (await rowY(page, WISH_DESC)) < (await rowY(page, BATCH_WISH_DESC))).toBe(true);

    // Third click clears the sort — arrow reverts to the idle ⇅, grouped default returns
    await sortBtn.click();
    await expect(sortBtn).not.toContainText(/↑|↓/);

    await context.close();
  });

  test("the ID column sorts by the display-ID hierarchy", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const sortBtn = page.getByRole("button", { name: /Sort by ID/ });

    // Ascending: one child's practical wish (A) precedes their fun wish (B)
    await sortBtn.click();
    await expect(sortBtn).toContainText("↑");
    await expect.poll(async () => (await rowY(page, WISH_DESC)) < (await rowY(page, FUN_WISH_DESC))).toBe(true);

    // Descending reverses the pair
    await sortBtn.click();
    await expect(sortBtn).toContainText("↓");
    await expect.poll(async () => (await rowY(page, FUN_WISH_DESC)) < (await rowY(page, WISH_DESC))).toBe(true);

    // Third click clears it
    await sortBtn.click();
    await expect(sortBtn).not.toContainText(/↑|↓/);

    await context.close();
  });

  test("drag reorders columns, order persists across reload, reset restores default", async ({ browser }) => {
    if (!state.adminUserId) test.skip();

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");

    // Normalize column preferences (see resetColumnsViaTableSettings).
    await resetColumnsViaTableSettings(page);
    await expect(giftHeaders(page)).toHaveText(DEFAULT_GIFT_HEADERS, { timeout: 10_000 });

    // Drag "Color" onto the left edge of "Size" → before it. The drag must
    // start in the cell's padding — starting inside the sort button or
    // filter input is ignored (text selection / editing keeps working).
    await headerCell(page, "Color").dragTo(headerCell(page, "Size"), {
      sourcePosition: { x: 2, y: 2 },
      targetPosition: { x: 4, y: 8 },
    });

    await expect(giftHeaders(page)).toHaveText([
      "ID⇅",
      "Person⇅",
      "Family⇅",
      "Type⇅",
      "Description⇅",
      "Color⇅",
      "Size⇅",
      "Purchased⇅",
    ]);

    // The custom order survives a reload (persisted in localStorage).
    await page.reload({ waitUntil: "networkidle" });
    await expect(giftHeaders(page)).toHaveText([
      "ID⇅",
      "Person⇅",
      "Family⇅",
      "Type⇅",
      "Description⇅",
      "Color⇅",
      "Size⇅",
      "Purchased⇅",
    ]);

    // "Reset order" appears only when the order is customized, and restores.
    const resetOrder = page.getByRole("button", { name: "Reset order" });
    await expect(resetOrder).toBeVisible();
    await resetOrder.click();
    await expect(giftHeaders(page)).toHaveText(DEFAULT_GIFT_HEADERS);
    await expect(resetOrder).not.toBeVisible();

    await context.close();
  });
});
