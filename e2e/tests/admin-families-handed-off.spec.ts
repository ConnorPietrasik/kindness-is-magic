/** Admin families list — handed-off boolean filter and handed-off date-range header filter. */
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
  stamped15: `HO Stamped 15 ${SUFFIX}`,
  stamped17: `HO Stamped 17 ${SUFFIX}`,
  unstamped: `HO Unstamped ${SUFFIX}`,
  // 07:30Z on 2026-12-15 is 23:30 Pacific on 2026-12-14 — same UTC day as
  // stamped15, different Pacific day.
  pacificPrev: `HO Pacific Prev ${SUFFIX}`,
} as const;

const testData: { referrerId?: number; familyIds: number[] } = { familyIds: [] };

test.describe.serial("Admin families — handed-off filter", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    const referrer = await createReferrerWithUserAndCredentials(api, {
      name: `E2E HO Ref ${SUFFIX}`,
      familyLimit: 5,
      phoneNumber: "555-000-8888",
      email: `e2e-ho-ref-${SUFFIX}@example.com`,
      password: PASSWORD,
    });
    testData.referrerId = referrer.referrerId;

    const families: Array<{ name: string; handedOffAt?: string }> = [
      { name: NAMES.stamped15, handedOffAt: "2026-12-15T14:30:00Z" },
      { name: NAMES.pacificPrev, handedOffAt: "2026-12-15T07:30:00Z" },
      { name: NAMES.unstamped },
      { name: NAMES.stamped17, handedOffAt: "2026-12-17T14:30:00Z" },
    ];
    for (const { name, handedOffAt } of families) {
      const family = await createFamilyViaApi(api, referrer.referrerId, {
        familyName: name,
        familyWish: "A warm winter",
        contactName: `HO Contact ${SUFFIX}`,
        phoneNumber: "555-222-3333",
        address: `1 HO Avenue ${SUFFIX}`,
        handedOffAt,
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

  test("handed off filter narrows to stamped and unstamped families", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();

    /* Narrow to just this spec's families first — the filter then runs
       against a single page, instead of paging through the whole list. */
    await page.getByLabel("Search families and people").fill(SUFFIX);
    await expect(page.getByRole("row").filter({ hasText: NAMES.stamped15 })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(4);

    await page.getByLabel("Handed off filter").selectOption("true");
    await expect(page.getByRole("row").filter({ hasText: NAMES.stamped15 })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(3);

    await page.getByLabel("Handed off filter").selectOption("false");
    await expect(page.getByRole("row").filter({ hasText: NAMES.unstamped })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await context.close();
  });

  test("handed off header date range narrows by Pacific day", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();

    /* Reveal the hidden Handed Off column */
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Handed Off", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Handed Off" })).toBeVisible({ timeout: 10_000 });

    await page.getByLabel("Search families and people").fill(SUFFIX);
    await expect(page.getByRole("row").filter({ hasText: NAMES.stamped15 })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(4);

    await page.getByLabel("Handed Off from").fill("2026-12-14");
    await page.getByLabel("Handed Off to").fill("2026-12-14");
    await expect(page.getByRole("row").filter({ hasText: NAMES.pacificPrev })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByLabel("Handed Off from").fill("2026-12-15");
    await page.getByLabel("Handed Off to").fill("2026-12-15");
    await expect(page.getByRole("row").filter({ hasText: NAMES.stamped15 })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByLabel("Handed Off from").fill("2026-12-16");
    await page.getByLabel("Handed Off to").fill("");
    await expect(page.getByRole("row").filter({ hasText: NAMES.stamped17 })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await context.close();
  });
});
