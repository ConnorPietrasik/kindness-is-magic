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
