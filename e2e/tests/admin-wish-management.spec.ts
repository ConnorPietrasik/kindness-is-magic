/** Admin Wish Management — view wishes, filter, search, edit, mark/unmark purchased, batch assign. */
import { test, expect } from "@playwright/test";
import { cellUnder, formatDay } from "../helpers/assertions";
import {
  batchAssignWishesViaApi,
  batchMarkReceivedViaApi,
  createIsolatedFamilyScenario,
  deleteReferrerViaApi,
  deleteFamilyViaApi,
  deleteUserViaApi,
  loginViaApi,
  listWishesViaApi,
  createPersonViaApi,
  pacificToday,
} from "../helpers/api";

// ── Read-only tests (CSV-seeded data — safe for parallel) ───────────────────

test.describe("Admin Wish Management — read-only", () => {
  test("page loads with seeded wishes", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("heading", { name: "Manage Wishes" })).toBeVisible();
    // Wishes are grouped by family (family wish first in each family block) —
    // a seeded family name should appear
    await expect(page.getByRole("table")).toContainText("The Williams Family", { timeout: 10_000 });
    // The ID column (wish display_id) is visible by default. The header is a
    // sort button, so the th's accessible name is composed from the button's
    // aria-label ("Sort by ID") — match the cell by its text prefix instead
    // (same trap as admin-assigned-gifts.spec.ts).
    await expect(page.locator("thead").getByRole("columnheader").filter({ hasText: /^ID/ })).toBeVisible();

    await context.close();
  });

  test("filter by family narrows the list", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Type the family name into the Family column's search input
    await page.getByLabel("Filter by Family").fill("The Williams Family");

    // Wait for the table to narrow — only Williams wishes should appear
    await expect(page.getByRole("table")).not.toContainText("The Rodriguez Family", { timeout: 10_000 });
    await expect(page.getByRole("table")).toContainText("The Williams Family");

    await context.close();
  });

  test("filter by purchased status", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    const statusSelect = page.getByLabel("Purchased filter");

    // "Unpurchased" should show wishes
    await statusSelect.selectOption({ label: "Unpurchased" });
    await expect(page.getByRole("table")).toBeVisible();
    const unpurchasedCount = await page.getByRole("row").count();

    // Switch to "Purchased" — count may differ (state from prior runs)
    await statusSelect.selectOption({ label: "Purchased" });
    await page.waitForTimeout(500); // wait for re-render
    const purchasedCount = await page.getByRole("row").count();

    // Unpurchased should have at least as many rows as purchased (seed data has many unpurchased)
    expect(unpurchasedCount).toBeGreaterThanOrEqual(purchasedCount);

    // Reset to "All" for subsequent tests
    await statusSelect.selectOption({ label: "All statuses" });

    await context.close();
  });

  test("filter by received status", async ({ browser, request }) => {
    // Isolated family with exactly one received wish, so each filter value
    // has a known row set (header + 3 wishes unfiltered) instead of relying
    // on whatever state the shared seed data happens to be in.
    const suffix = Math.random().toString(36).slice(2, 8);
    const receivedDesc = `Received e2e wish ${suffix}`;
    const funDesc = `Received fun e2e wish ${suffix}`;
    const familyDesc = `Received family e2e wish ${suffix}`;
    const created: { referrerId?: number; referrerUserId?: number; familyId?: number } = {};

    // loginViaApi returns the test's own request fixture — never dispose it;
    // Playwright tears it down at test end.
    const api = await loginViaApi(request);
    const scenario = await createIsolatedFamilyScenario(api, suffix, {
      familyWish: familyDesc,
      personWish: receivedDesc,
      personFunWish: funDesc,
    });
    created.referrerId = scenario.referrerId;
    created.referrerUserId = scenario.referrerUserId;
    created.familyId = scenario.familyId;

    const { wishes } = await listWishesViaApi(api, { familyId: scenario.familyId });
    const target = wishes.find((w) => w.description === receivedDesc);
    if (!target) throw new Error("Setup: the practical wish is missing");
    await batchMarkReceivedViaApi(api, [target.id]);

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();
    try {
      await page.goto("/admin/wishes");
      await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

      // Narrow to the isolated family first (debounced column filter)
      await page.getByLabel("Filter by Family").fill(suffix);
      await expect(page.getByRole("row")).toHaveCount(4, { timeout: 10_000 });

      const receivedSelect = page.getByLabel("Received filter");

      await receivedSelect.selectOption({ label: "Received" });
      await expect(page.getByRole("row")).toHaveCount(2, { timeout: 10_000 });
      await expect(page.getByRole("table")).toContainText(receivedDesc);
      await expect(page.getByRole("table")).not.toContainText(funDesc);
      await expect(page.getByRole("table")).not.toContainText(familyDesc);

      await receivedSelect.selectOption({ label: "Not received" });
      await expect(page.getByRole("row")).toHaveCount(3, { timeout: 10_000 });
      await expect(page.getByRole("table")).toContainText(funDesc);
      await expect(page.getByRole("table")).toContainText(familyDesc);
      await expect(page.getByRole("table")).not.toContainText(receivedDesc);

      await receivedSelect.selectOption({ label: "All" });
      await expect(page.getByRole("row")).toHaveCount(4, { timeout: 10_000 });
    } finally {
      await context.close();
      if (created.familyId) await deleteFamilyViaApi(api, created.familyId);
      if (created.referrerUserId) await deleteUserViaApi(api, created.referrerUserId);
      if (created.referrerId) await deleteReferrerViaApi(api, created.referrerId);
    }
  });

  test("search filters by description", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    await page.getByLabel("Search every column").fill("backpack");
    // Wait for table to update
    await expect(page.getByRole("table")).toContainText("backpack", { timeout: 10_000 });

    await context.close();
  });

  test("global search matches a deep field (family address)", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // The Williams family's address is unique to that family — only the
    // everything-search (which covers family_address) can match it
    await page.getByLabel("Search every column").fill("842 Elm Street Apt 3");
    await expect(page.getByRole("table")).toContainText("The Williams Family", { timeout: 10_000 });
    await expect(page.getByRole("table")).not.toContainText("The Rodriguez Family");

    await context.close();
  });
});

// ── Mutation tests (isolated family — no parallel collisions) ───────────────

const MUTATION_SUFFIX = Math.random().toString(36).slice(2, 8);
const MUTATION_PERSON_NAME = `WishMut ${MUTATION_SUFFIX}`;
const MUTATION_WISH_DESC = `Edited e2e wish ${MUTATION_SUFFIX}`;

const mutationData: {
  referrerId?: number;
  referrerUserId?: number;
  familyId?: number;
  purchaserUserId?: number;
} = {};

const FUN_WISH_DESC = `Original fun wish ${MUTATION_SUFFIX}`;

test.describe.serial("Admin Wish Management — mutations", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    const scenario = await createIsolatedFamilyScenario(api, MUTATION_SUFFIX, {
      personName: MUTATION_PERSON_NAME,
      personWish: "Original wish description",
      personFunWish: FUN_WISH_DESC,
    });

    mutationData.referrerId = scenario.referrerId;
    mutationData.referrerUserId = scenario.referrerUserId;
    mutationData.familyId = scenario.familyId;

    // Create a purchaser user for batch-assign test
    const purchaserResp = await api.post("/api/admin/users", {
      data: {
        email: `e2e-purchaser-wish-${MUTATION_SUFFIX}@example.com`,
        password: "Password123!",
        role: "purchaser",
        display_name: `Purchaser ${MUTATION_SUFFIX}`,
      },
    });
    if (purchaserResp.ok()) {
      const purchaserData = (await purchaserResp.json()) as { id: number };
      mutationData.purchaserUserId = purchaserData.id;
    }

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    if (mutationData.purchaserUserId) {
      await deleteUserViaApi(authed, mutationData.purchaserUserId);
    }
    if (mutationData.familyId) {
      await deleteFamilyViaApi(authed, mutationData.familyId);
    }
    if (mutationData.referrerUserId) {
      await deleteUserViaApi(authed, mutationData.referrerUserId);
    }
    if (mutationData.referrerId) {
      await deleteReferrerViaApi(authed, mutationData.referrerId);
    }
    await authed.dispose();
  });

  test("ID column shows the created wish's display_id", async ({ browser }) => {
    if (!mutationData.familyId || !mutationData.referrerId) test.skip();

    // Expected display_id is derived from the scenario's structure, not from
    // the API: the isolated referrer has exactly one (verified) family, and
    // that family has exactly one person — positions are 1/1, so the fun
    // wish's flat display id is `{referrerId}-1-1B` (fun → "B"). The UI is
    // the only thing under test.
    const expectedDisplayId = `${mutationData.referrerId}-1-1B`;

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Filter to our isolated family (family names carry the unique suffix)
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    // The fun wish row's ID cell (the row checkbox cell precedes it; ID is the first visible column) shows the expected display_id
    const funRow = page.getByRole("row").filter({ hasText: FUN_WISH_DESC });
    await expect(funRow.getByRole("cell").nth(1)).toHaveText(expectedDisplayId, { timeout: 10_000 });

    await context.close();
  });

  test("filter by display ID narrows the list to one wish", async ({ browser }) => {
    if (!mutationData.familyId || !mutationData.referrerId) test.skip();

    // Same derivation as the test above: the isolated referrer's only family
    // has one person, so the fun wish's display id is `{referrerId}-1-1B`.
    const expectedDisplayId = `${mutationData.referrerId}-1-1B`;

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    await page.getByLabel("Filter by ID").fill(expectedDisplayId);

    // The anchored match leaves the fun wish alone — the family wish and the
    // practical wish share its prefix but not the whole ID. Header row + one.
    await expect(page.getByRole("row")).toHaveCount(2, { timeout: 10_000 });
    await expect(page.getByRole("row").filter({ hasText: FUN_WISH_DESC })).toBeVisible();

    // Clearing it brings the family's rows back
    await page.getByLabel("Filter by ID").fill("");
    await expect(page.getByRole("row").filter({ hasText: MUTATION_PERSON_NAME })).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("edit wish description and save", async ({ browser }) => {
    if (!mutationData.familyId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Filter to our isolated family so we don't accidentally edit another test's wish
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    // Wait for table to show our person's wishes
    await expect(page.getByRole("table")).toContainText(MUTATION_PERSON_NAME, { timeout: 10_000 });

    // Click Edit on our person's row (the family wish is a separate row now)
    const ourRow = page.getByRole("row").filter({ hasText: MUTATION_PERSON_NAME }).first();
    await ourRow.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByText("Edit Wish")).toBeVisible();

    // Clear and type new description (exact — the header's "Filter by
    // Description" input also matches the substring)
    const descInput = page.getByLabel("Description", { exact: true });
    await descInput.clear();
    await descInput.fill(MUTATION_WISH_DESC);

    // Save
    await page.getByRole("button", { name: "Update" }).click();

    // Verify the new description appears in the table
    await expect(page.getByRole("table")).toContainText(MUTATION_WISH_DESC, { timeout: 10_000 });

    await context.close();
  });

  test("mark wish as purchased", async ({ browser }) => {
    if (!mutationData.familyId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Filter to our isolated family
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    // Filter to unpurchased wishes
    const statusSelect = page.getByLabel("Purchased filter");
    await statusSelect.selectOption({ label: "Unpurchased" });
    await expect(page.getByRole("table")).toBeVisible();

    // Wait for our person's wish to appear
    await expect(page.getByRole("table")).toContainText(MUTATION_PERSON_NAME, { timeout: 10_000 });

    // Find the Mark purchased button on our person's row
    const ourRow = page.getByRole("row").filter({ hasText: MUTATION_PERSON_NAME }).first();
    const markBtn = ourRow.getByRole("button", { name: "Mark purchased" });

    if (await markBtn.count() > 0) {
      await markBtn.click();

      // Dialog opens
      await expect(page.getByText(/Mark wish for/)).toBeVisible({ timeout: 10_000 });

      // Fill purchased where and submit (scoped to the dialog — the header's
      // "Filter by Purchased Where" input also matches the substring)
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Purchased Where").fill("E2E Test Store");
      await dialog.getByRole("button", { name: "Mark purchased" }).click();

      // Success toast appears
      await expect(page.getByText("Wish marked as purchased")).toBeVisible({ timeout: 10_000 });
    }

    await context.close();
  });

  test("unmark wish as purchased", async ({ browser }) => {
    if (!mutationData.familyId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Filter to our isolated family
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    const ourRow = page.getByRole("row").filter({ hasText: MUTATION_PERSON_NAME }).first();
    await expect(ourRow).toBeVisible({ timeout: 10_000 });

    // The mark test (earlier in this serial group) purchased our row, so
    // the undo has a purchased row
    const unmarkBtn = ourRow.getByRole("button", { name: "Unmark purchased" });
    await expect(unmarkBtn).toBeVisible({ timeout: 10_000 });

    // Click the undo and confirm in the confirmation dialog
    await unmarkBtn.click();
    await expect(page.getByRole("alertdialog")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("alertdialog").getByRole("button", { name: "Yes, unmark" }).click();

    // Success toast; the row goes back to the mark button (admins can re-mark)
    await expect(page.getByText("Wish unmarked as purchased")).toBeVisible({ timeout: 10_000 });
    await expect(ourRow.getByRole("button", { name: "Mark purchased" })).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("marking someone else's wish purchased offers to hand it to the admin", async ({ browser, request }) => {
    const { familyId, purchaserUserId } = mutationData;
    if (!familyId || !purchaserUserId) {
      test.skip();
      return;
    }

    // Setup: the fun wish goes to the test purchaser, so the admin's mark is a takeover
    const api = await loginViaApi(request);
    const { wishes } = await listWishesViaApi(api, { familyId, purchased: "false" });
    const funWish = wishes.find((w) => w.description === FUN_WISH_DESC);
    if (!funWish) throw new Error("Setup: the fun wish is not unpurchased");
    await batchAssignWishesViaApi(api, [funWish.id], purchaserUserId);
    await api.dispose();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    const funRow = page.getByRole("row").filter({ hasText: FUN_WISH_DESC });
    await expect(funRow).toBeVisible({ timeout: 10_000 });
    await expect(await cellUnder(page, funRow, "Assigned To")).toHaveText(`Purchaser ${MUTATION_SUFFIX}`, { timeout: 10_000 });

    await funRow.getByRole("button", { name: "Mark purchased" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.getByLabel("Purchased Where").fill("E2E Takeover Store");
    await dialog.getByRole("button", { name: "Mark purchased" }).click();

    // The takeover offer names the current assignee
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Assign this wish to yourself?", { timeout: 10_000 });
    await expect(confirm).toContainText(`It's assigned to Purchaser ${MUTATION_SUFFIX}`);
    await confirm.getByRole("button", { name: "Yes, assign to me" }).click();

    await expect(page.getByText("Wish marked as purchased and assigned to you")).toBeVisible({ timeout: 10_000 });

    // The handover is real: the wish now sits on the admin's own assigned gifts.
    // Filter to the scenario's own row — the page is global, and leftover rows
    // (or a page full of admin-assigned wishes) would push ours away.
    await page.goto("/admin/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Filter by Description").fill(FUN_WISH_DESC);
    await expect(page.getByRole("row").filter({ hasText: FUN_WISH_DESC })).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("declining the takeover offer leaves the wish with its purchaser", async ({ browser, request }) => {
    const { familyId, purchaserUserId } = mutationData;
    if (!familyId || !purchaserUserId) {
      test.skip();
      return;
    }

    const api = await loginViaApi(request);
    const { wishes } = await listWishesViaApi(api, { familyId, purchased: "false" });
    // Any unpurchased wish but the fun one — the accept test just took that
    // one, and the person's practical wish may carry an edited description
    const target = wishes.find((w) => w.description !== FUN_WISH_DESC);
    if (!target) throw new Error("Setup: no unpurchased wish left in the family");
    await batchAssignWishesViaApi(api, [target.id], purchaserUserId);
    await api.dispose();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    const ourRow = page.getByRole("row").filter({ hasText: target.description });
    await expect(ourRow).toBeVisible({ timeout: 10_000 });

    await ourRow.getByRole("button", { name: "Mark purchased" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.getByRole("button", { name: "Mark purchased" }).click();

    // Declining still records the purchase — it only skips the handover
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Assign this wish to yourself?", { timeout: 10_000 });
    await confirm.getByRole("button", { name: `Leave it with Purchaser ${MUTATION_SUFFIX}` }).click();

    await expect(page.getByText("Wish marked as purchased", { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(await cellUnder(page, ourRow, "Assigned To")).toHaveText(`Purchaser ${MUTATION_SUFFIX}`, { timeout: 10_000 });

    await context.close();
  });

  test("batch mark-purchased offers to hand someone else's wish to the admin", async ({ browser, request }) => {
    const { familyId, purchaserUserId } = mutationData;
    if (!familyId || !purchaserUserId) {
      test.skip();
      return;
    }

    // Setup: the edited practical wish goes to the test purchaser, so the
    // batch mark is a takeover (the earlier tests may have left it either
    // purchased or not — re-marking is fine either way)
    const api = await loginViaApi(request);
    const { wishes } = await listWishesViaApi(api, { familyId });
    const target = wishes.find((w) => w.description === MUTATION_WISH_DESC);
    if (!target) throw new Error("Setup: the edited practical wish is missing");
    await batchAssignWishesViaApi(api, [target.id], purchaserUserId);
    await api.dispose();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    const targetRow = page.getByRole("row").filter({ hasText: MUTATION_WISH_DESC });
    await expect(targetRow).toBeVisible({ timeout: 10_000 });

    await targetRow.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Mark purchased (1)" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.getByRole("button", { name: "Mark purchased" }).click();

    // The takeover offer counts the wishes the admin doesn't already hold
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Assign these wishes to yourself?", { timeout: 10_000 });
    await expect(confirm).toContainText("1 of the 1 selected wish is assigned to someone else");
    await confirm.getByRole("button", { name: "Yes, assign to me" }).click();

    await expect(page.getByText("1 wish marked as purchased, 1 assigned to you")).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("batch assign wishes to a user", async ({ browser }) => {
    if (!mutationData.familyId || !mutationData.purchaserUserId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Filter to our isolated family
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    // Wait for our person's wishes to appear
    await expect(page.getByRole("table")).toContainText(MUTATION_PERSON_NAME, { timeout: 10_000 });

    // Select the first wish row checkbox (not the header "select all")
    // Our filtered table should only show our family's wishes
    const firstRowCheckbox = page.getByRole("row").nth(1).getByRole("checkbox");
    await firstRowCheckbox.click();

    // Batch assign button should show count
    await expect(page.getByRole("button", { name: "Batch assign (1)" })).toBeVisible();

    // Open batch assign dialog
    await page.getByRole("button", { name: "Batch assign (1)" }).click();
    // Dialog header contains "1 wish" inside <strong>
    await expect(page.getByText("1 wish")).toBeVisible({ timeout: 10_000 });

    // Select the test purchaser from the dropdown by its unique display
    // name (the dropdown leads with placeholder and "Unassigned" sentinel options, not users)
    await page
      .locator("label", { hasText: "Assign to" })
      .locator("..")
      .locator("select")
      .selectOption({ label: `Purchaser ${MUTATION_SUFFIX}` });

    // Submit — use exact match to avoid matching "Batch assign"
    await page.getByRole("button", { name: "Assign", exact: true }).click();

    // Success toast — exact match, so the unassign path's toast
    // ("1 wish unassigned") can never satisfy it
    await expect(page.getByText("1 wish assigned", { exact: true })).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("unassign a wish from the row menu", async ({ browser }) => {
    if (!mutationData.familyId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Filter to our isolated family and wait for the debounced filter to
    // apply — a positional row locator (nth(1)) is always visible on the
    // unfiltered table, so visibility alone would click the wrong row
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);
    await expect(page.getByRole("row")).toHaveCount(4, { timeout: 10_000 });

    // The batch-assign test (earlier in this serial group) assigned the
    // first data row — the family wish, which leads each family block in
    // the grouped default order — to the test purchaser
    const ourRow = page.getByRole("row").nth(1);

    // The quick unassign lives in the row's kebab menu
    await ourRow.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Unassign" }).click();

    // Confirm gate — the wish is assigned, so unassigning confirms first
    await expect(page.getByRole("alertdialog")).toContainText("Unassign this wish?", { timeout: 10_000 });
    await page.getByRole("alertdialog").getByRole("button", { name: "Yes, unassign" }).click();

    // Success toast; the menu item is gone once the row is unassigned
    await expect(page.getByText("1 wish unassigned")).toBeVisible({ timeout: 10_000 });
    await ourRow.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Unassign" })).toHaveCount(0);

    await context.close();
  });

  test("batch mark received — mark, then Clear unmarks the date", async ({ browser }) => {
    if (!mutationData.familyId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    const funRow = page.getByRole("row").filter({ hasText: FUN_WISH_DESC });
    await expect(funRow).toBeVisible({ timeout: 10_000 });

    // Received At is hidden by default — reveal it once up front so both
    // directions of the flow can be read off the cell. Revealing the column
    // refetches the list behind a full-page spinner that unmounts the table,
    // so wait for it to come back.
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Received At", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("columnheader").filter({ hasText: "Received At" })).toBeVisible({ timeout: 10_000 });
    await expect(funRow).toBeVisible({ timeout: 10_000 });

    // Mark first, so the un-mark has a real date to clear
    await funRow.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Mark received (1)" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });

    // The picker opens pre-filled with today, so Clear starts enabled
    const picker = dialog.getByLabel("Received At", { exact: true });
    const clear = dialog.getByRole("button", { name: "Clear", exact: true });
    await expect(picker).not.toHaveValue("");
    const markedDay = await picker.inputValue();
    await expect(clear).toBeEnabled();

    await dialog.getByRole("button", { name: "Mark received", exact: true }).click();
    await expect(page.getByText("1 wish marked as received")).toBeVisible({ timeout: 10_000 });
    await expect(await cellUnder(page, funRow, "Received At")).toHaveText(formatDay(markedDay), { timeout: 10_000 });

    // Clear empties the picker, which flips the dialog into its un-mark form,
    // and disables Clear itself — there is nothing left to clear
    await funRow.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Mark received (1)" }).click();
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await clear.click();
    await expect(picker).toHaveValue("");
    await expect(clear).toBeDisabled();
    await expect(dialog).toContainText("Unmark 1 wish as received");

    // Un-marking is destructive — it confirms first, like unmark purchased
    await dialog.getByRole("button", { name: "Unmark", exact: true }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toBeVisible({ timeout: 10_000 });
    await expect(confirm).toContainText("Unmark 1 wish as received?");
    await confirm.getByRole("button", { name: "Yes, unmark" }).click();

    // The toast tracks the flip — an un-mark isn't reported as a mark
    await expect(page.getByText("1 received date cleared")).toBeVisible({ timeout: 10_000 });
    await expect(dialog).toBeHidden({ timeout: 10_000 });

    // The cell is the real proof the date is gone rather than restamped
    await expect(await cellUnder(page, funRow, "Received At")).toHaveText("—", { timeout: 10_000 });

    await context.close();
  });

  test("marking an unassigned wish purchased claims it for the admin without asking", async ({ browser, request }) => {
    const { familyId } = mutationData;
    if (!familyId) {
      test.skip();
      return;
    }

    // Setup: a fresh person's wish — unassigned and unpurchased by construction,
    // so this can't disturb the state the earlier tests left behind. Last in
    // the serial group for the same reason: claiming the wish is this test's
    // payload, and nothing may depend on the state afterwards.
    const claimWishDesc = `E2E claim wish ${MUTATION_SUFFIX}`;
    const api = await loginViaApi(request);
    await createPersonViaApi(api, familyId, {
      givenName: `Claim ${MUTATION_SUFFIX}`,
      role: "son",
      age: 8,
      wish: claimWishDesc,
      size: "8",
      funWish: `E2E claim fun ${MUTATION_SUFFIX}`,
    });
    await api.dispose();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Filter by Family").fill(MUTATION_SUFFIX);

    const row = page.getByRole("row").filter({ hasText: claimWishDesc });
    await expect(row).toBeVisible({ timeout: 10_000 });

    await row.getByRole("button", { name: "Mark purchased" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.getByRole("button", { name: "Mark purchased" }).click();

    // Unassigned is claimed outright — no takeover offer, straight through
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByText("Wish marked as purchased and assigned to you")).toBeVisible({ timeout: 10_000 });

    await context.close();
  });
});

// ── Spreadsheet view (per-column search, date ranges, header sort) ──────────
//
// Own isolated family, separate from the mutation scenario above: the
// purchase date is controlled via the API so the date-range test can filter
// on a known day. created_at is not API-settable, so purchased_at is used.

const SHEET_SUFFIX = Math.random().toString(36).slice(2, 8);
const SHEET_WISH_DESC = `E2E sheet wish ${SHEET_SUFFIX}`;
const SHEET_FUN_DESC = `E2E sheet fun ${SHEET_SUFFIX}`;

const sheetData: {
  referrerId?: number;
  referrerUserId?: number;
  familyId?: number;
  /** "YYYY-MM-DD" day the practical wish was marked purchased on. */
  purchasedAt?: string;
} = {};

/** "YYYY-MM-DD" offset by N days (UTC). */
function plusDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

test.describe.serial("Admin Wish Management — spreadsheet view", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    const scenario = await createIsolatedFamilyScenario(api, SHEET_SUFFIX, {
      personWish: SHEET_WISH_DESC,
      personFunWish: SHEET_FUN_DESC,
    });

    sheetData.referrerId = scenario.referrerId;
    sheetData.referrerUserId = scenario.referrerUserId;
    sheetData.familyId = scenario.familyId;

    // Mark the practical wish purchased yesterday (Pacific day) — a known
    // day the date-range test can set exclusive day boundaries around.
    const wishes = await listWishesViaApi(api, { familyId: scenario.familyId });
    const practical = wishes.wishes.find((w) => w.description === SHEET_WISH_DESC);
    if (practical) {
      const purchasedDay = plusDays(pacificToday(), -1);
      const resp = await api.post(`/api/admin/wishes/${practical.id}/mark-purchased`, {
        data: { purchased_at: purchasedDay },
      });
      if (!resp.ok()) {
        const body = await resp.text();
        throw new Error(`mark-purchased setup failed (${resp.status()}): ${body}`);
      }
      sheetData.purchasedAt = purchasedDay;
    }

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    if (sheetData.familyId) {
      await deleteFamilyViaApi(authed, sheetData.familyId);
    }
    if (sheetData.referrerUserId) {
      await deleteUserViaApi(authed, sheetData.referrerUserId);
    }
    if (sheetData.referrerId) {
      await deleteReferrerViaApi(authed, sheetData.referrerId);
    }
    await authed.dispose();
  });

  test("per-column search narrows the table", async ({ browser }) => {
    if (!sheetData.familyId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // A unique, API-created value in the Description column's search input
    await page.getByLabel("Filter by Description").fill(SHEET_WISH_DESC);

    // Exactly one data row remains (plus the header row)
    await expect(page.getByRole("row")).toHaveCount(2, { timeout: 10_000 });
    await expect(page.getByRole("table")).toContainText(SHEET_WISH_DESC);

    await context.close();
  });

  test("two column searches at once AND", async ({ browser }) => {
    if (!sheetData.familyId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Family matches all three of our wishes (family wish + practical + fun)
    await page.getByLabel("Filter by Family").fill(SHEET_SUFFIX);
    await expect(page.getByRole("row")).toHaveCount(4, { timeout: 10_000 });

    // The Description filter narrows to the one wish it matches — the
    // filters AND together
    await page.getByLabel("Filter by Description").fill(SHEET_WISH_DESC);
    await expect(page.getByRole("row")).toHaveCount(2, { timeout: 10_000 });

    // A third filter matching nothing removes the last row (an OR would keep it)
    await page.getByLabel("Filter by Size").fill(`no-match-${SHEET_SUFFIX}`);
    await expect(page.getByText("No wishes found.")).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("date range (from/to) narrows the table", async ({ browser }) => {
    const purchasedDay = sheetData.purchasedAt;
    if (!purchasedDay) {
      test.skip();
      return;
    }

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    await page.getByLabel("Filter by Family").fill(SHEET_SUFFIX);
    await expect(page.getByRole("row")).toHaveCount(4, { timeout: 10_000 });

    // The purchased_at day, inclusive on both ends: the purchased wish stays,
    // the never-purchased fun wish drops out
    await page.getByLabel("Purchased from").fill(purchasedDay);
    await page.getByLabel("Purchased to").fill(purchasedDay);
    await expect(page.getByRole("row")).toHaveCount(2, { timeout: 10_000 });
    await expect(page.getByRole("table")).not.toContainText(SHEET_FUN_DESC);

    // A one-day window starting the day after the purchase: nothing in range
    const nextDay = plusDays(purchasedDay, 1);
    await page.getByLabel("Purchased from").fill(nextDay);
    await page.getByLabel("Purchased to").fill(nextDay);
    await expect(page.getByText("No wishes found.")).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("header click sorts rows, cycling asc → desc → clear", async ({ browser }) => {
    if (!sheetData.familyId) test.skip();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/wishes");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    await page.getByLabel("Filter by Family").fill(SHEET_SUFFIX);
    await expect(page.getByRole("row")).toHaveCount(4, { timeout: 10_000 });

    const sortBtn = page.getByRole("button", { name: "Sort by Description" });
    const yOf = (text: string) =>
      page
        .getByRole("row")
        .filter({ hasText: text })
        .first()
        .boundingBox()
        .then((box) => box!.y);

    // Ascending — "E2E sheet fun …" sorts before "E2E sheet wish …"
    await sortBtn.click();
    await expect(sortBtn).toContainText("↑");
    await expect.poll(async () => (await yOf(SHEET_FUN_DESC)) < (await yOf(SHEET_WISH_DESC))).toBe(true);

    // Descending reverses the two rows
    await sortBtn.click();
    await expect(sortBtn).toContainText("↓");
    await expect.poll(async () => (await yOf(SHEET_WISH_DESC)) < (await yOf(SHEET_FUN_DESC))).toBe(true);

    // Third click clears the sort — arrow reverts to the idle ⇅, grouped default returns
    await sortBtn.click();
    await expect(sortBtn).not.toContainText(/↑|↓/);

    await context.close();
  });
});
