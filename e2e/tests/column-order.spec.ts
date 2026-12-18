/**
 * Column drag-to-reorder e2e coverage for the admin list/detail tables and
 * the donor claim tables.
 *
 * Verifies the full user loop: drag a header onto another column, confirm the
 * visible order changes, confirm it survives a reload (localStorage), and
 * confirm "Reset order" (via the Table settings reset) restores the registry
 * default. The referrer-families and family-people tables keep their own
 * per-page order, separate from the main list pages' (an admin may use the
 * two tables for different purposes); those tests confirm the independence in
 * both directions, plus persistence and reset on the scoped table.
 *
 * Every admin test first restores default column preferences via the Table
 * settings reset (see resetColumnsViaTableSettings) so its default-header
 * assertions hold no matter what localStorage the storageState file carries.
 *
 * Data:
 * - Admin families / emails tests: no family data needed — the header row
 *   renders regardless of rows. The emails test creates a referrer + user and
 *   approves it (approval sends a logged email) so the table has a row.
 * - Referrer-families / family-people / donor tests: isolated family
 *   scenarios (same pattern as donor-self-service.spec.ts), cleaned up in
 *   afterAll.
 */
import { expect, test } from "@playwright/test";
import { resetColumnsViaTableSettings } from "../helpers/assertions";
import {
  approveWishChain,
  createDonorWithUser,
  createIsolatedFamilyScenario,
  createReferrerWithUserAndCredentials,
  deleteFamilyViaApi,
  deleteReferrerViaApi,
  deleteUserViaApi,
  loginViaApi,
} from "../helpers/api";

const STORAGE_ADMIN = "storage/admin.json";

/**
 * Header text of the admin families tables.
 *
 * The main families page leads with the bulk-selection checkbox column, whose
 * header carries no text of its own (the checkbox inside it is labelled), so
 * its lists start with an empty entry. The referrer-scoped table has no
 * selection column and asserts the plain lists.
 */
const FAMILY_HEADERS = [
  "",
  "ID",
  "Family Name",
  "Family Wish",
  "Contact",
  "Referrer",
  "Cash Only",
  "Referrer Notes",
  "Actions",
];
/** Main families page with "Referrer" dragged before "Family Wish". */
const FAMILY_HEADERS_REORDERED = [
  "",
  "ID",
  "Family Name",
  "Referrer",
  "Family Wish",
  "Contact",
  "Cash Only",
  "Referrer Notes",
  "Actions",
];
/** The referrer-scoped table's own (unchanged) default and reordered orders. */
const SCOPED_FAMILY_HEADERS = FAMILY_HEADERS.slice(1);
const SCOPED_FAMILY_HEADERS_REORDERED = FAMILY_HEADERS_REORDERED.slice(1);
/** "Referrer" dropped on the fixed Actions column, i.e. moved to the end. */
const FAMILY_HEADERS_WITH_TRAILER_LAST = [
  "",
  "ID",
  "Family Name",
  "Family Wish",
  "Contact",
  "Cash Only",
  "Referrer Notes",
  "Referrer",
  "Actions",
];

const familyHeaders = (page: import("@playwright/test").Page) => page.locator("thead").getByRole("columnheader");

/**
 * Drag a header to an absolute x. The Actions column is rendered by
 * `ResizeTh`, not `DraggableTh`, and its resize splitter sits over the cell, so
 * Playwright's `dragTo` refuses to drop there — the trailing-column test drives
 * the mouse directly instead.
 */
async function dragHeaderTo(page: import("@playwright/test").Page, source: string, targetX: number) {
  const box = await page.getByRole("columnheader", { name: source, exact: true }).boundingBox();
  if (!box) throw new Error(`no header named ${source}`);
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(targetX, y, { steps: 12 });
  // The browser only names a hover target on `dragover`, which it fires on a
  // timer — nudge and settle so the drop resolves before the button is released.
  await page.mouse.move(targetX + 3, y);
  await page.mouse.move(targetX, y);
  await page.waitForTimeout(300);
  await page.mouse.up();
}

test.describe("Admin families — column order", () => {
  test("drag reorders columns, order persists across reload, reset restores default", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    await page.goto("/admin/families");
    await page.waitForLoadState("networkidle");

    // Normalize column preferences (see resetColumnsViaTableSettings).
    await resetColumnsViaTableSettings(page);

    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS);

    // Drag "Referrer" onto the left edge of "Family Wish" → before it.
    const referrer = page.getByRole("columnheader", { name: "Referrer", exact: true });
    const familyWish = page.getByRole("columnheader", { name: "Family Wish" });
    await referrer.dragTo(familyWish, { targetPosition: { x: 4, y: 8 } });

    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS_REORDERED);

    // The custom order survives a reload (persisted in localStorage).
    await page.reload({ waitUntil: "networkidle" });
    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS_REORDERED);

    // "Reset order" appears only when the order is customized, and restores.
    const resetOrder = page.getByRole("button", { name: "Reset order" });
    await expect(resetOrder).toBeVisible();
    await resetOrder.click();
    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS);
    await expect(resetOrder).not.toBeVisible();

    await context.close();
  });

  test("dropping on the fixed Actions column moves the column to the end", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    await page.goto("/admin/families");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);
    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS);

    // "Referrer" sits mid-row; dropping it on Actions puts it last, immediately
    // before the fixed column. Actions is not a registry column, so the drop
    // resolves to "append" rather than to a key of its own.
    const actions = page.getByRole("columnheader", { name: "Actions" });
    const dropX = (await actions.boundingBox())!.x + 8;
    await dragHeaderTo(page, "Referrer", dropX);
    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS_WITH_TRAILER_LAST);

    // Dropping the already-last column on Actions is a no-op, not a crash.
    await dragHeaderTo(page, "Referrer", (await actions.boundingBox())!.x + 8);
    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS_WITH_TRAILER_LAST);

    await context.close();
  });
});

test.describe("Donor claim detail — wish table column order", () => {
  const SUFFIX = Math.random().toString(36).slice(2, 8);

  const scenarioData: {
    donor?: { userId: number; email: string; password: string };
    scenario?: {
      referrerId: number;
      referrerUserId: number;
      referrerEmail: string;
      referrerPassword: string;
      familyId: number;
      familyName: string;
      personId: number;
      personName: string;
    };
  } = {};

  test.beforeAll(async ({ request }) => {
    const api = await loginViaApi(request);

    const donor = await createDonorWithUser(api, {
      email: `e2e-donor-${SUFFIX}@example.com`,
      password: "Password123!",
      displayName: `Donor ${SUFFIX}`,
    });
    const scenario = await createIsolatedFamilyScenario(api, SUFFIX);
    // Fully approve the family so it shows up for claiming
    await approveWishChain(api, scenario.familyId, scenario.referrerEmail, scenario.referrerPassword);

    scenarioData.donor = donor;
    scenarioData.scenario = scenario;

    await api.dispose();
  });

  test.afterAll(async ({ request }) => {
    const authed = await loginViaApi(request);
    const { scenario, donor } = scenarioData;
    if (scenario?.familyId) await deleteFamilyViaApi(authed, scenario.familyId);
    if (scenario?.referrerUserId) await deleteUserViaApi(authed, scenario.referrerUserId);
    if (scenario?.referrerId) await deleteReferrerViaApi(authed, scenario.referrerId);
    if (donor?.userId) await deleteUserViaApi(authed, donor.userId);
    await authed.dispose();
  });

  const wishHeaders = (page: import("@playwright/test").Page) => page.locator("table").getByRole("columnheader");

  test("drag reorders the paired wish columns, order persists, reset restores default", async ({ browser }) => {
    const { donor, scenario } = scenarioData;
    if (!donor || !scenario) {
      test.skip(true, "scenario setup failed in beforeAll");
      return;
    }

    // --- Claim the isolated family through the donor UI ---
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email").fill(donor.email);
    await page.getByLabel("Password", { exact: true }).fill(donor.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/dashboard/);

    await page.goto(`/families/${scenario.familyId}/wish-list`);
    await expect(page.getByText("Family Members")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Sponsor this family" }).click();
    await expect(page.getByRole("heading", { name: "Sponsor This Family" })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Sponsor family" }).click();
    // Click through the celebratory success view to the claim detail page
    await expect(page.getByRole("heading", { name: /You made Family .*'s Christmas magical/ })).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "View your sponsorship" }).click();
    await page.waitForURL(/\/donor\/claims\/\d+/);
    await expect(page.getByText("Family Members & Wishes")).toBeVisible({ timeout: 10_000 });

    // --- Wish table column order ---
    await expect(wishHeaders(page)).toHaveText(["Name", "Age", "Practical Wish", "Fun Wish"]);

    // Drag "Fun Wish" onto the left edge of "Age" — the whole pair
    // (Practical + Fun) moves together and stays adjacent.
    const funWish = page.getByRole("columnheader", { name: "Fun Wish" });
    const age = page.getByRole("columnheader", { name: "Age" });
    await funWish.dragTo(age, { targetPosition: { x: 4, y: 8 } });

    await expect(wishHeaders(page)).toHaveText(["Name", "Practical Wish", "Fun Wish", "Age"]);

    // Persists across reload.
    await page.reload({ waitUntil: "networkidle" });
    await expect(wishHeaders(page)).toHaveText(["Name", "Practical Wish", "Fun Wish", "Age"]);

    // Reset restores the default layout.
    await page.getByRole("button", { name: "Reset order" }).click();
    await expect(wishHeaders(page)).toHaveText(["Name", "Age", "Practical Wish", "Fun Wish"]);

    await context.close();
  });
});

test.describe("Admin referrer families — column order (per-page, independent of the main families page)", () => {
  const SUFFIX = Math.random().toString(36).slice(2, 8);
  const scenarioData: {
    scenario?: { referrerId: number; referrerUserId: number; familyId: number };
  } = {};

  test.beforeAll(async ({ request }) => {
    const api = await loginViaApi(request);
    const scenario = await createIsolatedFamilyScenario(api, SUFFIX);
    scenarioData.scenario = scenario;
    await api.dispose();
  });

  test.afterAll(async ({ request }) => {
    const authed = await loginViaApi(request);
    const { scenario } = scenarioData;
    if (scenario?.familyId) await deleteFamilyViaApi(authed, scenario.familyId);
    if (scenario?.referrerUserId) await deleteUserViaApi(authed, scenario.referrerUserId);
    if (scenario?.referrerId) await deleteReferrerViaApi(authed, scenario.referrerId);
    await authed.dispose();
  });

  test("keeps its own order independent of the main families page; persists, reset restores default", async ({ browser }) => {
    const scenario = scenarioData.scenario;
    if (!scenario) {
      test.skip(true, "scenario setup failed in beforeAll");
      return;
    }

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    // Reorder on the main families page (this order must not leak into the
    // referrer-scoped table).
    await page.goto("/admin/families");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);
    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS);

    const referrer = page.getByRole("columnheader", { name: "Referrer", exact: true });
    const familyWish = page.getByRole("columnheader", { name: "Family Wish" });
    await referrer.dragTo(familyWish, { targetPosition: { x: 4, y: 8 } });
    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS_REORDERED);

    // The referrer-scoped table keeps its own (default) order — per-page view.
    await page.goto(`/admin/referrers/${scenario.referrerId}/families`);
    await page.waitForLoadState("networkidle");
    const scopedHeaders = page.locator("thead").getByRole("columnheader");
    await expect(scopedHeaders).toHaveText(SCOPED_FAMILY_HEADERS);

    // A reorder here applies to this table only.
    const scopedReferrer = page.getByRole("columnheader", { name: "Referrer", exact: true });
    await scopedReferrer.dragTo(familyWish, { targetPosition: { x: 4, y: 8 } });
    await expect(scopedHeaders).toHaveText(SCOPED_FAMILY_HEADERS_REORDERED);

    // The per-page order survives a reload.
    await page.reload({ waitUntil: "networkidle" });
    await expect(scopedHeaders).toHaveText(SCOPED_FAMILY_HEADERS_REORDERED);

    // "Reset order" restores this page's default layout.
    const resetOrder = page.getByRole("button", { name: "Reset order" });
    await expect(resetOrder).toBeVisible();
    await resetOrder.click();
    await expect(scopedHeaders).toHaveText(SCOPED_FAMILY_HEADERS);
    await expect(resetOrder).not.toBeVisible();

    // The main families page's custom order is untouched by all of that.
    await page.goto("/admin/families");
    await page.waitForLoadState("networkidle");
    await expect(familyHeaders(page)).toHaveText(FAMILY_HEADERS_REORDERED);

    await context.close();
  });
});

test.describe("Admin family people — column order (per-page, independent of the main people page)", () => {
  const SUFFIX = Math.random().toString(36).slice(2, 8);
  const scenarioData: {
    scenario?: { referrerId: number; referrerUserId: number; familyId: number };
  } = {};

  test.beforeAll(async ({ request }) => {
    const api = await loginViaApi(request);
    const scenario = await createIsolatedFamilyScenario(api, SUFFIX);
    scenarioData.scenario = scenario;
    await api.dispose();
  });

  test.afterAll(async ({ request }) => {
    const authed = await loginViaApi(request);
    const { scenario } = scenarioData;
    if (scenario?.familyId) await deleteFamilyViaApi(authed, scenario.familyId);
    if (scenario?.referrerUserId) await deleteUserViaApi(authed, scenario.referrerUserId);
    if (scenario?.referrerId) await deleteReferrerViaApi(authed, scenario.referrerId);
    await authed.dispose();
  });

  // The Age header on the main people page carries the sort arrow glyph.
  // toHaveText matches text content — no space before the glyph. The th's
  // accessible name is composed from the inner sort button's aria-label
  // ("Sort by Age"), so locate the Age header by text, not accessible name.
  const DEFAULT_PEOPLE_HEADERS = ["ID", "Name", "Age⇅", "Wishes (Practical + Fun)", "Family", "Actions"];
  const DEFAULT_FAMILY_PEOPLE_HEADERS = ["ID", "Name", "Age", "Practical Wish", "Fun Wish", "Actions"];

  test("keeps its own order independent of the main people page; wish pair moves as a unit, reset restores default", async ({
    browser,
  }) => {
    const scenario = scenarioData.scenario;
    if (!scenario) {
      test.skip(true, "scenario setup failed in beforeAll");
      return;
    }

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    // Reorder on the main people page (drag Age before Name) — this order
    // must not leak into the family-scoped table.
    await page.goto("/admin/people");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);
    const peopleHeaders = page.locator("thead").getByRole("columnheader");
    await expect(peopleHeaders).toHaveText(DEFAULT_PEOPLE_HEADERS);

    const age = peopleHeaders.filter({ hasText: /^Age/ });
    const name = page.getByRole("columnheader", { name: "Name", exact: true });
    await age.dragTo(name, { targetPosition: { x: 4, y: 8 } });
    await expect(peopleHeaders).toHaveText(["ID", "Age⇅", "Name", "Wishes (Practical + Fun)", "Family", "Actions"]);

    // The family-scoped people table keeps its own (default) order — per-page
    // view (the Family column is omitted there; the wish pair renders as two
    // headers).
    await page.goto(`/admin/families/${scenario.familyId}/people`);
    await page.waitForLoadState("networkidle");
    const familyPeopleHeaders = page.locator("thead").getByRole("columnheader");
    await expect(familyPeopleHeaders).toHaveText(DEFAULT_FAMILY_PEOPLE_HEADERS);

    // Drag the second wish header — the whole pair moves before Name, still
    // adjacent (Age stays where it is — this page's default order).
    const funWish = page.getByRole("columnheader", { name: "Fun Wish" });
    await funWish.dragTo(name, { targetPosition: { x: 4, y: 8 } });
    await expect(familyPeopleHeaders).toHaveText([
      "ID",
      "Practical Wish",
      "Fun Wish",
      "Name",
      "Age",
      "Actions",
    ]);

    // The per-page order persists across reload.
    await page.reload({ waitUntil: "networkidle" });
    await expect(familyPeopleHeaders).toHaveText([
      "ID",
      "Practical Wish",
      "Fun Wish",
      "Name",
      "Age",
      "Actions",
    ]);

    // Reset restores this page's default layout.
    await page.getByRole("button", { name: "Reset order" }).click();
    await expect(familyPeopleHeaders).toHaveText(DEFAULT_FAMILY_PEOPLE_HEADERS);

    // The main people page's custom order is untouched by all of that.
    await page.goto("/admin/people");
    await page.waitForLoadState("networkidle");
    await expect(peopleHeaders).toHaveText(["ID", "Age⇅", "Name", "Wishes (Practical + Fun)", "Family", "Actions"]);

    await context.close();
  });
});

test.describe("Admin emails — column order", () => {
  const SUFFIX = Math.random().toString(36).slice(2, 8);
  const refData: { referrerId?: number; referrerUserId?: number } = {};

  // Approving the referrer sends (suppressed) approval email, which lands in
  // the sent-email log so the table has a row to render.
  test.beforeAll(async ({ request }) => {
    const api = await loginViaApi(request);
    const referrer = await createReferrerWithUserAndCredentials(api, {
      name: `E2E Email Ref ${SUFFIX}`,
      familyLimit: 1,
      phoneNumber: "555-000-8888",
      email: `e2e-email-ref-${SUFFIX}@example.com`,
      password: "Password123!",
    });
    const approveResp = await api.post(`/api/admin/referrers/${referrer.referrerId}/approve`);
    if (!approveResp.ok()) {
      const body = await approveResp.text();
      throw new Error(`referrer approve failed (${approveResp.status()}): ${body}`);
    }
    refData.referrerId = referrer.referrerId;
    refData.referrerUserId = referrer.userId;
    await api.dispose();
  });

  test.afterAll(async ({ request }) => {
    const authed = await loginViaApi(request);
    if (refData.referrerUserId) await deleteUserViaApi(authed, refData.referrerUserId);
    if (refData.referrerId) await deleteReferrerViaApi(authed, refData.referrerId);
    await authed.dispose();
  });

  test("drag reorders columns, order persists across reload, reset restores default", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    await page.goto("/admin/emails");
    await page.waitForLoadState("networkidle");
    await resetColumnsViaTableSettings(page);

    const headers = page.locator("thead").getByRole("columnheader");
    /* "Actions" is the fixed, non-reorderable last column (View) */
    await expect(headers).toHaveText(["Recipient", "Kind", "Status", "Sender", "Sent", "Actions"]);

    const sent = page.getByRole("columnheader", { name: "Sent", exact: true });
    const kind = page.getByRole("columnheader", { name: "Kind", exact: true });
    await sent.dragTo(kind, { targetPosition: { x: 4, y: 8 } });

    await expect(headers).toHaveText(["Recipient", "Sent", "Kind", "Status", "Sender", "Actions"]);

    // The custom order survives a reload (persisted in localStorage).
    await page.reload({ waitUntil: "networkidle" });
    await expect(headers).toHaveText(["Recipient", "Sent", "Kind", "Status", "Sender", "Actions"]);

    // "Reset order" appears only when the order is customized, and restores.
    const resetOrder = page.getByRole("button", { name: "Reset order" });
    await expect(resetOrder).toBeVisible();
    await resetOrder.click();
    await expect(headers).toHaveText(["Recipient", "Kind", "Status", "Sender", "Sent", "Actions"]);
    await expect(resetOrder).not.toBeVisible();

    await context.close();
  });
});
