/** Admin families — delivery date / time: admin-only setting, delivery visibility. */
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
import { findRowInTable, formatDay } from "../helpers/assertions";

const SUFFIX = Math.random().toString(36).slice(2, 8);
const PASSWORD = "Password123!";

const FAMILY_NAME = `PS Family ${SUFFIX}`;
const DELIVERY_DATE = "2026-12-15";
const DELIVERY_TIME = "morning" as const;
/* Second family, created with its schedule set via the API helper. */
const API_FAMILY_NAME = `PS API Family ${SUFFIX}`;
const API_DELIVERY_DATE = "2026-12-16";
const API_DELIVERY_TIME = "evening" as const;

const testData: {
  referrerId?: number;
  referrerUserId?: number;
  familyId?: number;
  apiFamilyId?: number;
  deliveryUserId?: number;
} = {};

test.describe.serial("Admin families — delivery schedule", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    const referrer = await createReferrerWithUser(api, {
      name: `E2E PS Ref ${SUFFIX}`,
      familyLimit: 5,
      phoneNumber: "555-000-7777",
      email: `e2e-ps-ref-${SUFFIX}@example.com`,
      password: PASSWORD,
    });
    testData.referrerId = referrer.referrerId;
    testData.referrerUserId = referrer.userId;

    const family = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: FAMILY_NAME,
      familyWish: "A warm winter",
      contactName: `PS Contact ${SUFFIX}`,
      phoneNumber: "555-222-4444",
      address: `1 PS Avenue ${SUFFIX}`,
    });
    testData.familyId = family.familyId;

    const deliveryResp = await api.post("/api/admin/users", {
      data: {
        email: `e2e-ps-delivery-${SUFFIX}@example.com`,
        password: PASSWORD,
        role: "delivery",
        display_name: `PS Delivery ${SUFFIX}`,
      },
    });
    if (!deliveryResp.ok()) throw new Error(`delivery user creation failed (${deliveryResp.status()})`);
    testData.deliveryUserId = ((await deliveryResp.json()) as { id: number }).id;
    await assignFamiliesToDeliveryViaApi(api, [family.familyId], testData.deliveryUserId);

    const apiFamily = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: API_FAMILY_NAME,
      familyWish: "A warm winter",
      contactName: `PS API Contact ${SUFFIX}`,
      phoneNumber: "555-222-4445",
      address: `2 PS Avenue ${SUFFIX}`,
      deliveryDate: API_DELIVERY_DATE,
      deliveryTime: API_DELIVERY_TIME,
    });
    testData.apiFamilyId = apiFamily.familyId;
    await assignFamiliesToDeliveryViaApi(api, [apiFamily.familyId], testData.deliveryUserId);

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    if (testData.familyId) await deleteFamilyViaApi(api, testData.familyId);
    if (testData.apiFamilyId) await deleteFamilyViaApi(api, testData.apiFamilyId);
    if (testData.deliveryUserId) await deleteUserViaApi(api, testData.deliveryUserId);
    if (testData.referrerUserId) await deleteUserViaApi(api, testData.referrerUserId);
    if (testData.referrerId) await deleteReferrerViaApi(api, testData.referrerId);
    await api.dispose();
  });

  test("admin sets the delivery schedule and it shows in the table and on the delivery slip", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Search families and people").fill(FAMILY_NAME);
    const row = await findRowInTable(page, FAMILY_NAME);
    expect(row).not.toBeNull();

    await row!.getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("Delivery Date", { exact: true }).fill(DELIVERY_DATE);
    await page.getByLabel("Delivery Time", { exact: true }).selectOption(DELIVERY_TIME);
    await page.getByRole("button", { name: "Update" }).click();
    await expect(page.getByLabel("Delivery Date", { exact: true })).toHaveCount(0, { timeout: 10_000 });

    /* Reveal the hidden delivery columns and check the cells */
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Delivery Date", { exact: true }).check();
    await page.getByLabel("Delivery Time", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Delivery Date" })).toBeVisible({ timeout: 10_000 });
    const updatedRow = page.getByRole("row").filter({ hasText: FAMILY_NAME });
    await expect(updatedRow).toContainText(formatDay(DELIVERY_DATE), { timeout: 10_000 });
    await expect(updatedRow).toContainText("Morning", { timeout: 10_000 });

    await page.goto("/admin/delivery-slips");
    const card = page.locator(".delivery-slip-card").filter({ hasText: FAMILY_NAME });
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card).toContainText(`Delivery: ${formatDay(DELIVERY_DATE)} Morning`);

    await context.close();
  });

  test("delivery dashboard and slips show the delivery schedule", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(`e2e-ps-delivery-${SUFFIX}@example.com`);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

    await page.goto("/delivery");
    await expect(page.getByRole("heading", { name: "Assigned Families" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(`Delivery: ${formatDay(DELIVERY_DATE)} Morning`)).toBeVisible({ timeout: 10_000 });

    await page.goto("/delivery/delivery-slips");
    const card = page.locator(".delivery-slip-card").filter({ hasText: FAMILY_NAME });
    await expect(card).toHaveCount(1, { timeout: 10_000 });
    await expect(card).toContainText(`Delivery: ${formatDay(DELIVERY_DATE)} Morning`);

    await context.close();
  });

  test("a schedule set at creation via the API shows on the delivery dashboard and slips", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(`e2e-ps-delivery-${SUFFIX}@example.com`);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

    await page.goto("/delivery");
    await expect(page.getByRole("heading", { name: "Assigned Families" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(`Delivery: ${formatDay(API_DELIVERY_DATE)} Evening`)).toBeVisible({ timeout: 10_000 });

    await page.goto("/delivery/delivery-slips");
    const card = page.locator(".delivery-slip-card").filter({ hasText: API_FAMILY_NAME });
    await expect(card).toHaveCount(1, { timeout: 10_000 });
    await expect(card).toContainText(`Delivery: ${formatDay(API_DELIVERY_DATE)} Evening`);

    await context.close();
  });

  test("referrer edit form has no delivery schedule controls", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(`e2e-ps-ref-${SUFFIX}@example.com`);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });

    await page.goto("/referrer/families");
    await expect(page.getByText(FAMILY_NAME)).toBeVisible({ timeout: 10_000 });
    await page.getByRole("row").filter({ hasText: FAMILY_NAME }).getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("heading", { name: "Edit Family" })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByLabel("Delivery Date", { exact: true })).toHaveCount(0);
    await expect(page.getByLabel("Delivery Time", { exact: true })).toHaveCount(0);

    await context.close();
  });
});
