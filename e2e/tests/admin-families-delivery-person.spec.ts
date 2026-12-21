/** Admin families list — filter and sort by delivery person. */
import { test, expect } from "@playwright/test";
import {
  assignFamiliesToDeliveryViaApi,
  createFamilyViaApi,
  createReferrerWithUserAndCredentials,
  deleteFamilyViaApi,
  deleteReferrerViaApi,
  deleteUserViaApi,
  loginViaApi,
} from "../helpers/api";

const SUFFIX = Math.random().toString(36).slice(2, 8);
const PASSWORD = "Password123!";

const NAMES = {
  zoe: `DP Zoe ${SUFFIX}`,
  amy: `DP Amy ${SUFFIX}`,
  plain: `DP Plain ${SUFFIX}`,
} as const;

const testData: {
  referrerId?: number;
  familyIds: number[];
  deliveryUserIds: number[];
  amyId?: number;
} = { familyIds: [], deliveryUserIds: [] };

async function createDeliveryUser(api: Awaited<ReturnType<typeof loginViaApi>>, email: string, displayName: string): Promise<number> {
  const resp = await api.post("/api/admin/users", {
    data: { email, password: PASSWORD, role: "delivery", display_name: displayName },
  });
  if (!resp.ok()) {
    throw new Error(`delivery user creation failed (${resp.status()}): ${await resp.text()}`);
  }
  return ((await resp.json()) as { id: number }).id;
}

test.describe.serial("Admin families — delivery person filter and sort", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    const referrer = await createReferrerWithUserAndCredentials(api, {
      name: `E2E DP Ref ${SUFFIX}`,
      familyLimit: 5,
      phoneNumber: "555-000-7777",
      email: `e2e-dp-ref-${SUFFIX}@example.com`,
      password: PASSWORD,
    });
    testData.referrerId = referrer.referrerId;

    /* Zoe is created first, so default (id) order differs from alphabetical. */
    const zoeId = await createDeliveryUser(api, `e2e-dp-zoe-${SUFFIX}@example.com`, `Zoe Driver ${SUFFIX}`);
    const amyId = await createDeliveryUser(api, `e2e-dp-amy-${SUFFIX}@example.com`, `Amy Driver ${SUFFIX}`);
    testData.deliveryUserIds.push(zoeId, amyId);
    testData.amyId = amyId;

    const families: Record<keyof typeof NAMES, number> = {} as Record<keyof typeof NAMES, number>;
    for (const key of Object.keys(NAMES) as Array<keyof typeof NAMES>) {
      const family = await createFamilyViaApi(api, referrer.referrerId, {
        familyName: NAMES[key],
        familyWish: "A warm winter",
        contactName: `DP Contact ${SUFFIX}`,
        phoneNumber: "555-222-4444",
        address: `1 DP Avenue ${SUFFIX}`,
      });
      families[key] = family.familyId;
      testData.familyIds.push(family.familyId);
    }
    await assignFamiliesToDeliveryViaApi(api, [families.zoe], zoeId);
    await assignFamiliesToDeliveryViaApi(api, [families.amy], amyId);

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    for (const familyId of testData.familyIds) await deleteFamilyViaApi(api, familyId);
    for (const userId of testData.deliveryUserIds) await deleteUserViaApi(api, userId);
    if (testData.referrerId) await deleteReferrerViaApi(api, testData.referrerId);
    await api.dispose();
  });

  test("delivery person filter narrows by assigned, unassigned, and specific person", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();

    /* Narrow to just this spec's families first — the filter then runs
       against a single page, instead of paging through the whole list. */
    await page.getByLabel("Search families and people").fill(SUFFIX);
    await expect(page.getByRole("row").filter({ hasText: NAMES.zoe })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(3);

    await page.getByLabel("Delivery person filter").selectOption("assigned");
    await expect(page.locator("tbody tr")).toHaveCount(2);

    await page.getByLabel("Delivery person filter").selectOption("unassigned");
    await expect(page.getByRole("row").filter({ hasText: NAMES.plain })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await page.getByLabel("Delivery person filter").selectOption(String(testData.amyId));
    await expect(page.getByRole("row").filter({ hasText: NAMES.amy })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("tbody tr")).toHaveCount(1);

    await context.close();
  });

  test("delivery person header sorts alphabetically, unassigned last ascending", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();

    /* Reveal the hidden Delivery Person column */
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Delivery Person", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Delivery Person" })).toBeVisible({ timeout: 10_000 });

    /* Narrow to just this spec's families */
    await page.getByLabel("Search families and people").fill(SUFFIX);
    await expect(page.getByRole("row").filter({ hasText: NAMES.zoe })).toBeVisible({ timeout: 10_000 });

    const rowOrder = async (): Promise<string[]> => {
      const texts = await page.locator("tbody tr").allInnerTexts();
      return texts.filter((text) => Object.values(NAMES).some((name) => text.includes(name)));
    };
    const indexOf = (order: string[], name: string) => order.findIndex((text) => text.includes(name));

    const sortButton = page.getByRole("button", { name: /Sort by Delivery Person/ });
    await sortButton.click();
    await expect
      .poll(async () => {
        const order = await rowOrder();
        return (
          indexOf(order, NAMES.amy) < indexOf(order, NAMES.zoe) &&
          indexOf(order, NAMES.zoe) < indexOf(order, NAMES.plain)
        );
      })
      .toBe(true);

    await sortButton.click();
    await expect
      .poll(async () => {
        const order = await rowOrder();
        return (
          indexOf(order, NAMES.plain) < indexOf(order, NAMES.zoe) &&
          indexOf(order, NAMES.zoe) < indexOf(order, NAMES.amy)
        );
      })
      .toBe(true);

    await context.close();
  });
});
