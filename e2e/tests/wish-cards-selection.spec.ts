/**
 * Wish-card selection print — print cards for particular wishes.
 *
 *  - Each list row's kebab menu has "Print wish card" → the sheet page with
 *    `?wish_ids=<id>` renders exactly that wish's card.
 *  - The checkbox selection + "Print wish cards (n)" toolbar button prints
 *    exactly the selected wishes (grouped by family, selected copy).
 *  - Purchaser: their assigned gifts (selection restricted to their wishes —
 *    a non-assigned wish ID in the URL shows the error state).
 *  - Admin: own "My Assigned Gifts" page, plus the general Manage Wishes
 *    page (any active wish — assigned or not — is printable).
 *
 * Self-contained: setup creates a referrer with two families (each with a
 * family wish + one child with practical/fun) plus two purchasers and an
 * admin (admin API). Assignments: practical wishes → purchaser, one fun
 * wish → second purchaser (the 403 case), family wish 1 → admin. Family
 * wish 2 and fun wish 2 stay unassigned (the no-assignment-filter case).
 * Everything is cleaned up in afterAll.
 */
import { expect, test } from "@playwright/test";
import { loginAs } from "../helpers/auth";
import {
  batchAssignWishesViaApi,
  createFamilyViaApi,
  createPersonViaApi,
  createReferrerWithUser,
  deleteFamilyViaApi,
  deletePersonViaApi,
  deleteReferrerViaApi,
  deleteUserViaApi,
  listWishesViaApi,
  loginViaApi,
} from "../helpers/api";

const SUFFIX = Math.random().toString(36).slice(2, 8);
const PASSWORD = "Password123!";

/* Unique identifying texts — each card/row is located by its wish description */
const FAMILY_WISH_1 = `E2E wc-sel family wish 1 ${SUFFIX}`;
const FAMILY_WISH_2 = `E2E wc-sel family wish 2 ${SUFFIX}`;
const PRACTICAL_1 = `E2E wc-sel coat wish 1 ${SUFFIX}`;
const FUN_1 = `E2E wc-sel lego wish 1 ${SUFFIX}`;
const PRACTICAL_2 = `E2E wc-sel scooter wish 2 ${SUFFIX}`;
const FUN_2 = `E2E wc-sel kite wish 2 ${SUFFIX}`;
const CHILD_1 = `Alice ${SUFFIX}`;
const CHILD_2 = `Bob ${SUFFIX}`;

/* Created-ID trackers — populated in beforeAll, read in afterAll */
const testData: {
  referrerId?: number;
  referrerUserId?: number;
  familyIds: number[];
  personIds: number[];
  purchaserEmail: string;
  purchaserUserId?: number;
  otherPurchaserEmail: string;
  otherPurchaserUserId?: number;
  adminEmail: string;
  adminUserId?: number;
  /* Wish DB ids (recorded at setup so URL assertions don't scrape the UI) */
  practical1Id?: number;
  practical2Id?: number;
  fun1Id?: number;
  familyWish1Id?: number;
  familyWish2Id?: number;
  fun2Id?: number;
} = {
  familyIds: [],
  personIds: [],
  purchaserEmail: `e2e-wcsel-purchaser-${SUFFIX}@example.com`,
  otherPurchaserEmail: `e2e-wcsel-purchaser2-${SUFFIX}@example.com`,
  adminEmail: `e2e-wcsel-admin-${SUFFIX}@example.com`,
};

async function createUserViaApi(
  request: import("@playwright/test").APIRequestContext,
  email: string,
  role: "purchaser" | "admin"
): Promise<number> {
  const resp = await request.post("/api/admin/users", { data: { email, password: PASSWORD, role } });
  if (!resp.ok()) {
    throw new Error(`createUserViaApi(${email}, ${role}) failed (${resp.status()}): ${await resp.text()}`);
  }
  const result = (await resp.json()) as { id: number };
  return result.id;
}

/** The sheet's card set, asserted by wish description. */
async function expectExactlyCards(page: import("@playwright/test").Page, descriptions: string[]) {
  const cards = page.locator("article.wish-card");
  await expect(cards).toHaveCount(descriptions.length, { timeout: 10_000 });
  for (const desc of descriptions) {
    await expect(cards.filter({ hasText: desc })).toHaveCount(1);
  }
}

/** The row for a wish (its description is unique per run). */
function wishRow(page: import("@playwright/test").Page, description: string) {
  return page.locator("tr", { hasText: description });
}

/** Click the row's kebab menu and its "Print wish card" item. */
async function printWishCardFromRow(page: import("@playwright/test").Page, description: string) {
  const row = wishRow(page, description);
  await row.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Print wish card" }).click();
}

test.describe.serial("Wish-card selection print", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    const referrer = await createReferrerWithUser(api, {
      name: `E2E WCSel Ref ${SUFFIX}`,
      familyLimit: 5,
      phoneNumber: "555-000-9996",
      email: `e2e-wcsel-ref-${SUFFIX}@example.com`,
      password: PASSWORD,
    });
    testData.referrerId = referrer.referrerId;
    testData.referrerUserId = referrer.userId;

    /* Family 1: family wish + child (practical + fun) */
    const fam1 = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: `E2E WCSel Family A ${SUFFIX}`,
      familyWish: FAMILY_WISH_1,
      contactName: `WCSel Contact A ${SUFFIX}`,
      phoneNumber: "555-222-3331",
      address: `1 WCSel Lane ${SUFFIX}`,
    });
    testData.familyIds.push(fam1.familyId);
    const child1 = await createPersonViaApi(api, fam1.familyId, {
      givenName: CHILD_1,
      role: "son",
      age: 7,
      wish: PRACTICAL_1,
      size: "7",
      funWish: FUN_1,
    });
    testData.personIds.push(child1.personId);

    /* Family 2: family wish + child (practical + fun) */
    const fam2 = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: `E2E WCSel Family B ${SUFFIX}`,
      familyWish: FAMILY_WISH_2,
      contactName: `WCSel Contact B ${SUFFIX}`,
      phoneNumber: "555-222-3332",
      address: `2 WCSel Lane ${SUFFIX}`,
    });
    testData.familyIds.push(fam2.familyId);
    const child2 = await createPersonViaApi(api, fam2.familyId, {
      givenName: CHILD_2,
      role: "daughter",
      age: 9,
      wish: PRACTICAL_2,
      funWish: FUN_2,
    });
    testData.personIds.push(child2.personId);

    testData.purchaserUserId = await createUserViaApi(api, testData.purchaserEmail, "purchaser");
    testData.otherPurchaserUserId = await createUserViaApi(api, testData.otherPurchaserEmail, "purchaser");
    testData.adminUserId = await createUserViaApi(api, testData.adminEmail, "admin");

    /* Record the wish DB ids, then assign:
       practical 1 + practical 2 → purchaser, fun 1 → second purchaser,
       family wish 1 → admin. Family wish 2 + fun 2 stay unassigned. */
    const fam1Wishes = (await listWishesViaApi(api, { familyId: fam1.familyId })).wishes;
    const fam2Wishes = (await listWishesViaApi(api, { familyId: fam2.familyId })).wishes;
    const byDesc = new Map([...fam1Wishes, ...fam2Wishes].map((w) => [w.description, w.id]));
    testData.practical1Id = byDesc.get(PRACTICAL_1);
    testData.practical2Id = byDesc.get(PRACTICAL_2);
    testData.fun1Id = byDesc.get(FUN_1);
    testData.familyWish1Id = byDesc.get(FAMILY_WISH_1);
    testData.familyWish2Id = byDesc.get(FAMILY_WISH_2);
    testData.fun2Id = byDesc.get(FUN_2);
    for (const id of [
      testData.practical1Id,
      testData.practical2Id,
      testData.fun1Id,
      testData.familyWish1Id,
      testData.familyWish2Id,
      testData.fun2Id,
    ]) {
      if (id === undefined) throw new Error(`setup: could not resolve a created wish id (suffix ${SUFFIX})`);
    }

    /* The loop above throws if any id is unresolved — non-null from here on */
    await batchAssignWishesViaApi(api, [testData.practical1Id!, testData.practical2Id!], testData.purchaserUserId);
    await batchAssignWishesViaApi(api, [testData.fun1Id!], testData.otherPurchaserUserId);
    await batchAssignWishesViaApi(api, [testData.familyWish1Id!], testData.adminUserId);

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    for (const personId of testData.personIds) await deletePersonViaApi(authed, personId);
    for (const familyId of testData.familyIds) await deleteFamilyViaApi(authed, familyId);
    if (testData.purchaserUserId) await deleteUserViaApi(authed, testData.purchaserUserId);
    if (testData.otherPurchaserUserId) await deleteUserViaApi(authed, testData.otherPurchaserUserId);
    if (testData.adminUserId) await deleteUserViaApi(authed, testData.adminUserId);
    if (testData.referrerUserId) await deleteUserViaApi(authed, testData.referrerUserId);
    if (testData.referrerId) await deleteReferrerViaApi(authed, testData.referrerId);
    await authed.dispose();
  });

  /* ---------------------------------------------------------------- */
  /* Purchaser — assigned gifts                                        */
  /* ---------------------------------------------------------------- */

  test("kebab menu prints a single assigned wish", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.purchaserEmail, password: PASSWORD });
    await page.goto("/purchaser/assigned-gifts");
    await expect(wishRow(page, PRACTICAL_1)).toBeVisible({ timeout: 10_000 });

    await printWishCardFromRow(page, PRACTICAL_1);

    await expect(page).toHaveURL(`/purchaser/wish-cards?wish_ids=${testData.practical1Id}`);
    /* The selection copy replaces the whole-assignment copy */
    await expect(page.getByText("One card per selected wish")).toBeVisible();
    await expectExactlyCards(page, [PRACTICAL_1]);
    /* Card content: display ID + person line + wish details */
    const card = page.locator("article.wish-card");
    await expect(card).toContainText(`Son ${CHILD_1}`);
    await expect(card).toContainText("Age 7 · Practical");
    await expect(card).toContainText("Size: 7");
    await expect(page.getByRole("link", { name: "← Assigned Gifts" })).toBeVisible();

    await context.close();
  });

  test("checkbox selection batch-prints the selected wishes", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.purchaserEmail, password: PASSWORD });
    await page.goto("/purchaser/assigned-gifts");
    await expect(wishRow(page, PRACTICAL_2)).toBeVisible({ timeout: 10_000 });

    /* Disabled until something is selected */
    await expect(page.getByRole("button", { name: "Print wish cards (0)" })).toBeDisabled();

    await wishRow(page, PRACTICAL_1).locator('input[type="checkbox"]').check();
    await wishRow(page, PRACTICAL_2).locator('input[type="checkbox"]').check();

    await page.getByRole("button", { name: "Print wish cards (2)" }).click();

    await expect(page).toHaveURL(/\/purchaser\/wish-cards\?wish_ids=/);
    const ids = new URL(page.url()).searchParams.get("wish_ids")!.split(",");
    expect(ids.sort()).toEqual([String(testData.practical1Id), String(testData.practical2Id)].sort());
    await expect(page.getByText("One card per selected wish")).toBeVisible();
    /* One family block per selected wish (different families) */
    await expectExactlyCards(page, [PRACTICAL_1, PRACTICAL_2]);

    await context.close();
  });

  test("a wish not assigned to the purchaser shows the error state", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.purchaserEmail, password: PASSWORD });
    /* FUN_1 is assigned to the second purchaser */
    await page.goto(`/purchaser/wish-cards?wish_ids=${testData.fun1Id}`);

    await expect(page.getByRole("heading", { name: "Unable to Load Wish Cards" })).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("article.wish-card")).toHaveCount(0);

    await context.close();
  });

  /* ---------------------------------------------------------------- */
  /* Admin — own assigned gifts                                        */
  /* ---------------------------------------------------------------- */

  test("kebab menu prints a single wish on the admin's own page", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.adminEmail, password: PASSWORD });
    await page.goto("/admin/assigned-gifts");
    await expect(wishRow(page, FAMILY_WISH_1)).toBeVisible({ timeout: 10_000 });

    await printWishCardFromRow(page, FAMILY_WISH_1);

    await expect(page).toHaveURL(`/admin/assigned-wish-cards?wish_ids=${testData.familyWish1Id}`);
    await expectExactlyCards(page, [FAMILY_WISH_1]);
    /* The family-wish card is the family-styled variant */
    await expect(page.locator("article.wish-card--family")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "← My Assigned Gifts" })).toBeVisible();

    await context.close();
  });

  test("checkbox selection batch-prints on the admin's own page", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.adminEmail, password: PASSWORD });
    await page.goto("/admin/assigned-gifts");
    await expect(wishRow(page, FAMILY_WISH_1)).toBeVisible({ timeout: 10_000 });

    await wishRow(page, FAMILY_WISH_1).locator('input[type="checkbox"]').check();
    await page.getByRole("button", { name: "Print wish cards (1)" }).click();

    await expect(page).toHaveURL(`/admin/assigned-wish-cards?wish_ids=${testData.familyWish1Id}`);
    await expectExactlyCards(page, [FAMILY_WISH_1]);

    await context.close();
  });

  /* ---------------------------------------------------------------- */
  /* Admin — Manage Wishes (any active wish, assigned or not)          */
  /* ---------------------------------------------------------------- */

  test("kebab menu prints an unassigned wish from Manage Wishes", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.adminEmail, password: PASSWORD });
    await page.goto("/admin/wishes");
    /* Narrow the list to this run's wishes */
    await page.getByLabel("Search every column").fill(SUFFIX);
    await expect(wishRow(page, FAMILY_WISH_2)).toBeVisible({ timeout: 10_000 });

    /* FAMILY_WISH_2 is unassigned — it still prints */
    await printWishCardFromRow(page, FAMILY_WISH_2);

    await expect(page).toHaveURL(`/admin/wishes/wish-cards?wish_ids=${testData.familyWish2Id}`);
    await expectExactlyCards(page, [FAMILY_WISH_2]);
    await expect(page.getByRole("link", { name: "← Manage Wishes" })).toBeVisible();

    await context.close();
  });

  test("checkbox selection prints a mix of assigned and unassigned wishes", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.adminEmail, password: PASSWORD });
    await page.goto("/admin/wishes");
    await page.getByLabel("Search every column").fill(SUFFIX);
    await expect(wishRow(page, FUN_2)).toBeVisible({ timeout: 10_000 });

    /* FUN_2 is unassigned; PRACTICAL_1 is assigned to the purchaser */
    await wishRow(page, FUN_2).locator('input[type="checkbox"]').check();
    await wishRow(page, PRACTICAL_1).locator('input[type="checkbox"]').check();

    await page.getByRole("button", { name: "Print wish cards (2)" }).click();

    await expect(page).toHaveURL(/\/admin\/wishes\/wish-cards\?wish_ids=/);
    const ids = new URL(page.url()).searchParams.get("wish_ids")!.split(",");
    expect(ids.sort()).toEqual([String(testData.fun2Id), String(testData.practical1Id)].sort());
    /* Cards from both families, grouped — person cards only (no family wish selected) */
    await expectExactlyCards(page, [PRACTICAL_1, FUN_2]);
    await expect(page.locator("article.wish-card--family")).toHaveCount(0);

    await context.close();
  });
});
