/**
 * Admin Assigned Wish Cards — the admin's own printable sheet (their "My
 * Assigned Gifts"), the same cards as the purchaser's sheet.
 *
 *  - Both entry points open the page: the dashboard "My Wish Cards" tile and
 *    the "Print all assigned" button on the My Assigned Gifts page.
 *  - The sheet holds one card per assigned wish, grouped by family —
 *    family-wish card first in each block, then people — the same cards as
 *    the purchaser's sheet.
 *  - "Hide wish details" prints the cards' identifying header only (ID, name,
 *    role, age) with no wish type word, no wish text and no size/color, for the
 *    final print that tags a wrapped gift without giving the wish away.
 *
 * Self-contained: setup creates a referrer with one family (family wish +
 * child with practical + fun) plus two fresh admin users (admin API),
 * assigns every wish of the family to the first admin, and cleans
 * everything up in afterAll. The seeded admin is never touched.
 */
import { expect, test } from "@playwright/test";
import { loginAs } from "../helpers/auth";
import { cellUnder, giftHeaders, resetColumnsViaTableSettings, triggerAfterPrintPopup } from "../helpers/assertions";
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

/* Unique identifying texts — each card is located by its wish description */
const FAMILY_WISH = `E2E awc family wish ${SUFFIX}`;
const PRACTICAL_WISH = `E2E awc coat wish ${SUFFIX}`;
const FUN_WISH = `E2E awc lego wish ${SUFFIX}`;
const CHILD_NAME = `Alice ${SUFFIX}`;
const FAMILY_NAME = `E2E AWC Family ${SUFFIX}`;

/* Created-ID trackers — populated in beforeAll, read in afterAll */
const testData: {
  referrerId?: number;
  referrerUserId?: number;
  familyId?: number;
  personId?: number;
  adminEmail: string;
  adminUserId?: number;
  emptyAdminEmail: string;
  emptyAdminUserId?: number;
} = {
  adminEmail: `e2e-awc-admin-${SUFFIX}@example.com`,
  emptyAdminEmail: `e2e-awc-admin-empty-${SUFFIX}@example.com`,
};

async function createAdminViaApi(request: import("@playwright/test").APIRequestContext, email: string): Promise<number> {
  const resp = await request.post("/api/admin/users", {
    data: { email, password: PASSWORD, role: "admin" },
  });
  if (!resp.ok()) {
    throw new Error(`createAdminViaApi(${email}) failed (${resp.status()}): ${await resp.text()}`);
  }
  const result = (await resp.json()) as { id: number };
  return result.id;
}

test.describe.serial("Admin Assigned Wish Cards", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    const referrer = await createReferrerWithUser(api, {
      name: `E2E AWC Ref ${SUFFIX}`,
      familyLimit: 5,
      phoneNumber: "555-000-9997",
      email: `e2e-awc-ref-${SUFFIX}@example.com`,
      password: PASSWORD,
    });
    testData.referrerId = referrer.referrerId;
    testData.referrerUserId = referrer.userId;

    const fam = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: FAMILY_NAME,
      familyWish: FAMILY_WISH,
      contactName: `AWC Contact ${SUFFIX}`,
      phoneNumber: "555-222-3332",
      address: `1 AWC Lane ${SUFFIX}`,
    });
    testData.familyId = fam.familyId;
    const child = await createPersonViaApi(api, fam.familyId, {
      givenName: CHILD_NAME,
      role: "son",
      age: 7,
      wish: PRACTICAL_WISH,
      size: "7",
      funWish: FUN_WISH,
    });
    testData.personId = child.personId;

    /* Two admins: the assigned one and an empty one (empty-state test) */
    testData.adminUserId = await createAdminViaApi(api, testData.adminEmail);
    testData.emptyAdminUserId = await createAdminViaApi(api, testData.emptyAdminEmail);

    /* Assign every wish of the family to the admin */
    const { wishes } = await listWishesViaApi(api, { familyId: fam.familyId });
    await batchAssignWishesViaApi(api, wishes.map((w) => w.id), testData.adminUserId);

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    if (testData.personId) await deletePersonViaApi(authed, testData.personId);
    if (testData.familyId) await deleteFamilyViaApi(authed, testData.familyId);
    if (testData.adminUserId) await deleteUserViaApi(authed, testData.adminUserId);
    if (testData.emptyAdminUserId) await deleteUserViaApi(authed, testData.emptyAdminUserId);
    if (testData.referrerUserId) await deleteUserViaApi(authed, testData.referrerUserId);
    if (testData.referrerId) await deleteReferrerViaApi(authed, testData.referrerId);
    await authed.dispose();
  });

  test("dashboard tile and assigned-gifts button both open the wish cards page", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    /* Admins land on /dashboard after login */
    await loginAs(page, { email: testData.adminEmail, password: PASSWORD });
    await expect(page).toHaveURL("/dashboard");

    /* Dashboard tile entry point — stable key, since the tile's accessible name also
       substring-matches the "Blank Wish Cards" tile's */
    await page.locator('a[data-tile-key="assigned-wish-cards"]').click();
    await expect(page).toHaveURL("/admin/assigned-wish-cards");
    await expect(page.getByRole("heading", { name: "My Wish Cards" })).toBeVisible({ timeout: 10_000 });

    /* Assigned-gifts "Print all assigned" entry point */
    await page.goto("/admin/assigned-gifts");
    await expect(page.getByRole("heading", { name: "My Assigned Gifts" })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Print all assigned" }).click();
    await expect(page).toHaveURL("/admin/assigned-wish-cards");

    await context.close();
  });

  test("renders one card per assigned wish, family card first", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.adminEmail, password: PASSWORD });
    await page.goto("/admin/assigned-wish-cards");
    const cards = page.locator("article.wish-card");
    await expect(cards).toHaveCount(3, { timeout: 10_000 });

    /* Each assigned wish lands on exactly one card */
    for (const desc of [FAMILY_WISH, PRACTICAL_WISH, FUN_WISH]) {
      await expect(cards.filter({ hasText: desc })).toHaveCount(1);
    }

    /* Flat display IDs: {referrer id}-{family pos}-{person pos}{suffix}.
       Our referrer's family is position 1; the child is person 1. */
    const ref = testData.referrerId;
    const monoIds = await cards.locator("span.font-mono").allTextContents();
    expect(monoIds).toEqual([`#${ref}-1-F`, `#${ref}-1-1A`, `#${ref}-1-1B`]);

    /* Person cards carry role name, age, and wish type */
    const practical = cards.nth(1);
    await expect(practical).toContainText(`Son ${CHILD_NAME}`);
    await expect(practical).toContainText("Age 7 · Practical");
    await expect(practical).toContainText("Size: 7");

    /* Family card: distinct style, no name/age — one, leading the block */
    const familyCards = page.locator("article.wish-card--family");
    await expect(familyCards).toHaveCount(1);
    await expect(familyCards.first()).toContainText(FAMILY_WISH);
    await expect(familyCards.first()).not.toContainText(/Age \d+/);

    /* No family PII on the sheet — the family is identified by display ID only */
    await expect(page.locator("body")).not.toContainText(FAMILY_NAME);

    await context.close();
  });

  test("hide wish details keeps the header and drops the wish content", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.adminEmail, password: PASSWORD });
    await page.goto("/admin/assigned-wish-cards");
    const cards = page.locator("article.wish-card");
    await expect(cards).toHaveCount(3, { timeout: 10_000 });

    /* Off by default — every wish reads on its card */
    const checkbox = page.getByRole("checkbox", { name: "Hide wish details" });
    await expect(checkbox).not.toBeChecked();
    for (const desc of [FAMILY_WISH, PRACTICAL_WISH, FUN_WISH]) {
      await expect(cards.filter({ hasText: desc })).toHaveCount(1);
    }

    /* On — same cards, same IDs, same identifying header ... */
    await checkbox.check();
    await expect(cards).toHaveCount(3);
    const ref = testData.referrerId;
    await expect(cards.locator("span.font-mono")).toHaveText([`#${ref}-1-F`, `#${ref}-1-1A`, `#${ref}-1-1B`]);
    const practical = cards.nth(1);
    await expect(practical).toContainText(`Son ${CHILD_NAME}`);
    await expect(practical).toContainText("Age 7");

    /* ... but neither the type word nor any wish content survives */
    await expect(practical).not.toContainText("Practical");
    await expect(cards.nth(2)).not.toContainText("Fun");
    await expect(page.locator("body")).not.toContainText(FAMILY_WISH);
    await expect(page.locator("body")).not.toContainText(PRACTICAL_WISH);
    await expect(page.locator("body")).not.toContainText(FUN_WISH);
    await expect(page.locator("body")).not.toContainText(/Size:/);

    await context.close();
  });

  test("shows the empty state when nothing is assigned", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.emptyAdminEmail, password: PASSWORD });
    await page.goto("/admin/assigned-wish-cards");

    await expect(page.getByText("No wishes to print yet.")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("article.wish-card")).toHaveCount(0);

    await context.close();
  });

  test("afterprint popup marks the sheet's wishes printed; the list shows and clears it", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await loginAs(page, { email: testData.adminEmail, password: PASSWORD });

    /* The sheet is a pure read — loading it stamps nothing */
    await page.goto("/admin/assigned-wish-cards");
    await expect(page.locator("article.wish-card")).toHaveCount(3, { timeout: 10_000 });
    await expect(page.getByRole("button", { name: /Mark unprinted/ })).toHaveCount(0);

    /* Print (button or Ctrl+P) → dialog closes → the afterprint popup */
    const dialog = await triggerAfterPrintPopup(page);
    await expect(dialog).toContainText("Printed these cards?");
    await expect(dialog).toContainText("Mark the 3 cards on this sheet as printed?");
    await dialog.getByRole("button", { name: "Mark printed" }).click();
    await expect(page.getByText("3 cards marked as printed")).toBeVisible({ timeout: 10_000 });

    /* The whole sheet is stamped — the toolbar offers to clear it */
    await expect(page.getByRole("button", { name: "Mark unprinted (3)" })).toBeVisible();

    /* The list shows the stamp in the (hidden-by-default) Printed column */
    await page.goto("/admin/assigned-gifts");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Printed", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(giftHeaders(page).filter({ hasText: /^Printed/ })).toBeVisible({ timeout: 10_000 });

    const row = page.getByRole("row").filter({ hasText: PRACTICAL_WISH });
    const printedCell = await cellUnder(page, row, "Printed");
    await expect(printedCell).toContainText("✓", { timeout: 10_000 });

    /* Kebab → Mark unprinted clears the stamp */
    await row.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Mark unprinted" }).click();
    await expect(page.getByText("Wish marked unprinted")).toBeVisible({ timeout: 10_000 });
    await expect(printedCell).not.toContainText("✓");

    /* Back on the sheet, only that one wish is unmarked — the toolbar
       counts the two still-marked cards */
    await page.goto("/admin/assigned-wish-cards");
    await expect(page.locator("article.wish-card")).toHaveCount(3, { timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Mark unprinted (2)" })).toBeVisible();

    await context.close();
  });
});
