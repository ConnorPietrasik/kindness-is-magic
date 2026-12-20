/** Admin families list — filter and sort by delivery method. */
import { test, expect } from "@playwright/test";
import {
  createReferrerWithUserAndCredentials,
  createFamilyViaApi,
  deleteFamilyViaApi,
  deleteReferrerViaApi,
  loginViaApi,
} from "../helpers/api";

const SUFFIX = Math.random().toString(36).slice(2, 8);
const PASSWORD = "Password123!";

const NAMES = {
  delivery: `DM Delivery ${SUFFIX}`,
  other: `DM Other ${SUFFIX}`,
  pickup: `DM Pickup ${SUFFIX}`,
  unset: `DM Unset ${SUFFIX}`,
} as const;

const testData: { referrerId?: number; familyIds: number[] } = { familyIds: [] };

test.describe.serial("Admin families — delivery method filter and sort", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    const referrer = await createReferrerWithUserAndCredentials(api, {
      name: `E2E DM Ref ${SUFFIX}`,
      familyLimit: 5,
      phoneNumber: "555-000-8888",
      email: `e2e-dm-ref-${SUFFIX}@example.com`,
      password: PASSWORD,
    });
    testData.referrerId = referrer.referrerId;

    // Creation order is deliberately not alphabetical, so the default
    // (referrer/id) order differs from both sort directions.
    const methods: Array<{ name: string; method?: "pickup" | "delivery" | "other" }> = [
      { name: NAMES.pickup, method: "pickup" },
      { name: NAMES.unset },
      { name: NAMES.other, method: "other" },
      { name: NAMES.delivery, method: "delivery" },
    ];
    for (const { name, method } of methods) {
      const family = await createFamilyViaApi(api, referrer.referrerId, {
        familyName: name,
        familyWish: "A warm winter",
        contactName: `DM Contact ${SUFFIX}`,
        phoneNumber: "555-222-3333",
        address: `1 DM Avenue ${SUFFIX}`,
        deliveryMethod: method,
      });
      testData.familyIds.push(family.familyId);
    }

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    for (const familyId of testData.familyIds) await deleteFamilyViaApi(api, familyId);
    if (testData.referrerId) await deleteReferrerViaApi(api, testData.referrerId);
    await api.dispose();
  });

  test("delivery method filter narrows the list, including unset", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();

    /* Narrow to just this spec's families first — the filter then runs
       against a single page, instead of paging through the whole list. */
    await page.getByLabel("Search families and people").fill(SUFFIX);
    await expect(page.getByRole("row").filter({ hasText: NAMES.pickup })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(4);

    await page.getByLabel("Delivery method filter").selectOption("pickup");
    await expect(page.getByRole("row").filter({ hasText: NAMES.pickup })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByLabel("Delivery method filter").selectOption("unset");
    await expect(page.getByRole("row").filter({ hasText: NAMES.unset })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await context.close();
  });

  test("delivery method header sorts alphabetically", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();

    /* Reveal the hidden Delivery Method column */
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Delivery Method", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Delivery Method" })).toBeVisible({ timeout: 10_000 });

    /* Narrow to just this spec's families */
    await page.getByLabel("Search families and people").fill(SUFFIX);
    await expect(page.getByRole("row").filter({ hasText: NAMES.pickup })).toBeVisible({ timeout: 10_000 });

    const rowOrder = async (): Promise<string[]> => {
      const texts = await page.locator("tbody tr").allInnerTexts();
      return texts.filter((text) => Object.values(NAMES).some((name) => text.includes(name)));
    };
    const indexOf = (order: string[], name: string) => order.findIndex((text) => text.includes(name));

    const sortButton = page.getByRole("button", { name: /Sort by Delivery Method/ });
    await sortButton.click();
    await expect
      .poll(async () => {
        const order = await rowOrder();
        return indexOf(order, NAMES.delivery) < indexOf(order, NAMES.other) && indexOf(order, NAMES.other) < indexOf(order, NAMES.pickup);
      })
      .toBe(true);

    await page.getByRole("button", { name: /Sort by Delivery Method/ }).click();
    await expect
      .poll(async () => {
        const order = await rowOrder();
        return indexOf(order, NAMES.pickup) < indexOf(order, NAMES.other) && indexOf(order, NAMES.other) < indexOf(order, NAMES.delivery);
      })
      .toBe(true);

    await context.close();
  });
});
