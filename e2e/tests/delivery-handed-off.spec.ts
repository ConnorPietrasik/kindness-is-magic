/** Handed-off timestamp: delivery-capable marking (now default, backdate, clear) and admin visibility. */
import { test, expect } from "@playwright/test";
import {
  assignFamiliesToDeliveryViaApi,
  createFamilyViaApi,
  createReferrerWithUser,
  deleteFamilyViaApi,
  deleteReferrerViaApi,
  deleteUserViaApi,
  loginViaApi,
} from "../helpers/api";
import { findRowInTable } from "../helpers/assertions";

const SUFFIX = Math.random().toString(36).slice(2, 8);
const PASSWORD = "Password123!";

const FAMILY_NAME = `HO Family ${SUFFIX}`;
const BACKDATED = "2026-12-15T14:30";
const ADMIN_HANDOFF = "2026-12-16T09:00";

const testData: {
  referrerId?: number;
  referrerUserId?: number;
  familyId?: number;
  deliveryUserId?: number;
} = {};

async function loginAsDelivery(browser: import("@playwright/test").Browser) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(`e2e-ho-delivery-${SUFFIX}@example.com`);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
  return { context, page };
}

test.describe.serial("Handed-off timestamp", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    const referrer = await createReferrerWithUser(api, {
      name: `E2E HO Ref ${SUFFIX}`,
      familyLimit: 5,
      phoneNumber: "555-000-7788",
      email: `e2e-ho-ref-${SUFFIX}@example.com`,
      password: PASSWORD,
    });
    testData.referrerId = referrer.referrerId;
    testData.referrerUserId = referrer.userId;

    const family = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: FAMILY_NAME,
      familyWish: "A warm winter",
      contactName: `HO Contact ${SUFFIX}`,
      phoneNumber: "555-222-4455",
      address: `1 HO Avenue ${SUFFIX}`,
    });
    testData.familyId = family.familyId;

    const deliveryResp = await api.post("/api/admin/users", {
      data: {
        email: `e2e-ho-delivery-${SUFFIX}@example.com`,
        password: PASSWORD,
        role: "delivery",
        display_name: `HO Delivery ${SUFFIX}`,
      },
    });
    if (!deliveryResp.ok()) throw new Error(`delivery user creation failed (${deliveryResp.status()})`);
    testData.deliveryUserId = ((await deliveryResp.json()) as { id: number }).id;
    await assignFamiliesToDeliveryViaApi(api, [family.familyId], testData.deliveryUserId);

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    if (testData.familyId) await deleteFamilyViaApi(api, testData.familyId);
    if (testData.deliveryUserId) await deleteUserViaApi(api, testData.deliveryUserId);
    if (testData.referrerUserId) await deleteUserViaApi(api, testData.referrerUserId);
    if (testData.referrerId) await deleteReferrerViaApi(api, testData.referrerId);
    await api.dispose();
  });

  test("delivery person stamps now by default, then backdates and clears", async ({ browser }) => {
    const { context, page } = await loginAsDelivery(browser);

    await page.goto("/delivery");
    await expect(page.getByRole("heading", { name: "Assigned Families" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Mark handed off" })).toBeVisible({ timeout: 10_000 });

    /* Default: the picker is prefilled with the current date/time, so a bare Save stamps now. */
    await page.getByRole("button", { name: "Mark handed off" }).click();
    const picker = page.locator('input[type="datetime-local"]');
    await expect(picker).toHaveValue(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, { timeout: 10_000 });
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Handed off:", { exact: false })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Change handed-off time" })).toBeVisible();

    /* Backdate through the picker. */
    await page.getByRole("button", { name: "Change handed-off time" }).click();
    await page.locator('input[type="datetime-local"]').fill(BACKDATED);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText(/Dec 15, 2026.*2:30/)).toBeVisible({ timeout: 10_000 });

    /* Clear it again. */
    await page.getByRole("button", { name: "Clear" }).click();
    await expect(page.getByRole("button", { name: "Mark handed off" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Handed off:", { exact: false })).toHaveCount(0);

    await context.close();
  });

  test("admin sets the handed-off time in the edit form and it shows in the table", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Search families and people").fill(FAMILY_NAME);
    const row = await findRowInTable(page, FAMILY_NAME);
    expect(row).not.toBeNull();

    await row!.getByRole("button", { name: "Edit" }).click();
    await page.locator('input[type="datetime-local"]').fill(ADMIN_HANDOFF);
    await page.getByRole("button", { name: "Update" }).click();
    await expect(page.locator('input[type="datetime-local"]')).toHaveCount(0, { timeout: 10_000 });

    /* Reveal the hidden Handed Off column and check the cell. */
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Handed Off", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Handed Off" })).toBeVisible({ timeout: 10_000 });
    const updatedRow = page.getByRole("row").filter({ hasText: FAMILY_NAME });
    await expect(updatedRow).toContainText("Dec 16, 2026, 9:00 AM", { timeout: 10_000 });

    await context.close();
  });

  test("admin marks a family handed off from the row actions dropdown", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Search families and people").fill(FAMILY_NAME);
    const row = await findRowInTable(page, FAMILY_NAME);
    expect(row).not.toBeNull();

    /* The previous test left the family handed off, so the menu offers Change. */
    await row!.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Change handed-off time" }).click();
    await expect(page.locator('input[type="datetime-local"]')).toHaveValue(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, { timeout: 10_000 });
    await page.locator('input[type="datetime-local"]').fill(BACKDATED);
    await page.getByRole("button", { name: "Save" }).click();

    /* The stamp persisted — the edit form is prefilled with the backdated value. */
    await (await findRowInTable(page, FAMILY_NAME))!.getByRole("button", { name: "Edit" }).click();
    await expect(page.locator('input[type="datetime-local"]')).toHaveValue(BACKDATED, { timeout: 10_000 });
    await (await findRowInTable(page, FAMILY_NAME))!.getByRole("button", { name: "Done" }).click();

    /* The row now offers Change (not Mark), and the dialog clears it. */
    await (await findRowInTable(page, FAMILY_NAME))!.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Change handed-off time" }).click();
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await (await findRowInTable(page, FAMILY_NAME))!.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Mark handed off" })).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("referrer edit form has no handed-off control", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(`e2e-ho-ref-${SUFFIX}@example.com`);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

    await page.goto("/referrer/families");
    await expect(page.getByText(FAMILY_NAME)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("row").filter({ hasText: FAMILY_NAME }).getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("heading", { name: "Edit Family" })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('input[type="datetime-local"]')).toHaveCount(0);

    await context.close();
  });
});

// ── Bulk handed-off (families created via API) ─────────────────────────────

const BULK_SUFFIX = Math.random().toString(36).slice(2, 8);
// Both names share the searchable prefix below — the list search is a plain
// substring match, so one term narrows the table to exactly these two rows.
const BULK_FAMILY_A = `E2E Bulk Handed Off ${BULK_SUFFIX} A`;
const BULK_FAMILY_B = `E2E Bulk Handed Off ${BULK_SUFFIX} B`;
const BULK_HANDOFF = "2026-12-15T14:30";
const bulkData: { referrerId?: number; referrerUserId?: number; familyIds: number[] } = { familyIds: [] };

test.describe.serial("Admin bulk handed-off", () => {
  test.beforeAll(async ({ request }) => {
    const api = await loginViaApi(request);

    const referrer = await createReferrerWithUser(api, {
      name: `E2E Bulk HO Ref ${BULK_SUFFIX}`,
      familyLimit: 5,
      phoneNumber: "555-000-7788",
      email: `e2e-bulk-ho-ref-${BULK_SUFFIX}@example.com`,
      password: PASSWORD,
    });
    bulkData.referrerId = referrer.referrerId;
    bulkData.referrerUserId = referrer.userId;

    /* A already carries a hand-off (so setting the batch one is an overwrite),
       B carries none. */
    const { familyId: familyAId } = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: BULK_FAMILY_A,
      familyWish: "Bulk handed-off wish",
      contactName: "Bulk Handed Off Contact",
      phoneNumber: "5551234567",
      address: "none",
      handedOffAt: "2026-12-14T09:00:00Z",
    });
    const { familyId: familyBId } = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: BULK_FAMILY_B,
      familyWish: "Bulk handed-off wish",
      contactName: "Bulk Handed Off Contact",
      phoneNumber: "5551234567",
      address: "none",
    });
    bulkData.familyIds = [familyAId, familyBId];
    await api.dispose();
  });

  test.afterAll(async ({ request }) => {
    const api = await loginViaApi(request);
    for (const id of bulkData.familyIds) await deleteFamilyViaApi(api, id);
    if (bulkData.referrerUserId) await deleteUserViaApi(api, bulkData.referrerUserId);
    if (bulkData.referrerId) await deleteReferrerViaApi(api, bulkData.referrerId);
    await api.dispose();
  });

  async function selectBoth(browser: import("@playwright/test").Browser) {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();
    await page.goto("/admin/families");
    await page.getByLabel("Search families and people").fill(`E2E Bulk Handed Off ${BULK_SUFFIX}`);
    await expect(page.getByRole("row").filter({ hasText: BULK_FAMILY_A }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("row").filter({ hasText: BULK_FAMILY_B }).first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole("checkbox", { name: `Select ${BULK_FAMILY_A}` }).check();
    await page.getByRole("checkbox", { name: `Select ${BULK_FAMILY_B}` }).check();
    await page.getByRole("button", { name: "Mark handed off (2)" }).click();
    return { context, page };
  }

  test("admin marks several families handed off with one time, then clears it", async ({ browser }) => {
    const { context, page } = await selectBoth(browser);

    /* Stamp both at the shared time — only A has a hand-off, so it confirms */
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("Mark 2 families handed off");
    await page.locator('input[type="datetime-local"]').fill(BULK_HANDOFF);
    await dialog.getByRole("button", { name: "Save" }).click();

    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("1 of 2 selected families has a different handed-off time and will be changed.");
    await confirm.getByRole("button", { name: "Yes, set" }).click();

    await expect(page.getByText("Handed off saved for 2 families")).toBeVisible({ timeout: 10_000 });

    /* The Handed Off column is the read-back: both rows show the shared time */
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Handed Off", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    for (const familyName of [BULK_FAMILY_A, BULK_FAMILY_B]) {
      const row = page.getByRole("row").filter({ hasText: familyName });
      await expect(row).toContainText("Dec 15, 2026, 2:30 PM", { timeout: 10_000 });
    }

    await context.close();

    /* Clearing the selection takes the hand-off off both — same dialog, Clear */
    const cleared = await selectBoth(browser);
    await cleared.page.getByRole("dialog").getByRole("button", { name: "Clear" }).click();

    const clearConfirm = cleared.page.getByRole("alertdialog");
    await expect(clearConfirm).toContainText("2 of 2 selected families have a handed-off time and will be cleared.");
    await clearConfirm.getByRole("button", { name: "Yes, clear" }).click();

    await expect(cleared.page.getByText("Handed-off time cleared for 2 families")).toBeVisible({ timeout: 10_000 });

    /* Both rows offer Mark again, not Change — the hand-off is gone */
    for (const familyName of [BULK_FAMILY_A, BULK_FAMILY_B]) {
      const row = cleared.page.getByRole("row").filter({ hasText: familyName });
      await row.getByRole("button", { name: "More actions" }).click();
      await expect(cleared.page.getByRole("menuitem", { name: "Mark handed off" })).toBeVisible({ timeout: 10_000 });
      await cleared.page.keyboard.press("Escape");
    }

    await cleared.context.close();
  });
});
