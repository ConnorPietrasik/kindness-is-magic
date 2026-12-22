/** Role Downstream — purchaser assigned gifts, delivery slips, and the public wish list. */
import { test, expect } from "@playwright/test";
import type { APIRequestContext } from "@playwright/test";
import {
  createReferrerWithUser,
  createFamilyViaApi,
  createPersonViaApi,
  approveWishChain,
  batchAssignWishesViaApi,
  assignFamiliesToDeliveryViaApi,
  listWishesViaApi,
  deleteReferrerViaApi,
  deleteFamilyViaApi,
  deleteUserViaApi,
  loginViaApi,
} from "../helpers/api";
import { cellUnder, formatDay } from "../helpers/assertions";

const PASSWORD = "Password123!";
/* Received day for the batch-mark-received test — back-dated through the
   dialog's picker so the assertion proves the entered day is stored. */
const RECEIVED_AT = "2026-04-18";

/* Shared, non-identifying — safe for all three chains to reuse */
const TEST_FAMILY_ADDRESS = "456 Downstream Avenue";
const TEST_FAMILY_PHONE = "555-111-2222";
/** Delivery method the delivery chain's family is seeded with. */
const DELIVERY_METHOD = "pickup";
/** Display label for `DELIVERY_METHOD` (stored values are lowercase). */
const DELIVERY_METHOD_LABEL = "Pickup";

/* Import-time random suffixes — one per group (see file header) */
const randomSuffix = () => Math.random().toString(36).slice(2, 8);

interface ChainNames {
  referrerName: string;
  referrerEmail: string;
  familyName: string;
  earlyFamilyName: string;
  personName: string;
  earlyPersonName: string;
  purchaserEmail: string;
  purchaserDisplay: string;
  deliveryEmail: string;
  deliveryDisplay: string;
}

function chainNames(suffix: string): ChainNames {
  return {
    referrerName: `E2E Downstream Ref ${suffix}`,
    referrerEmail: `e2e-ds-ref-${suffix}@example.com`,
    familyName: `E2E Downstream Family ${suffix}`,
    earlyFamilyName: `E2E Downstream Early Family ${suffix}`,
    personName: `Child ${suffix}`,
    earlyPersonName: `Early Child ${suffix}`,
    purchaserEmail: `e2e-purchaser-${suffix}@example.com`,
    purchaserDisplay: `Purchaser ${suffix}`,
    deliveryEmail: `e2e-delivery-${suffix}@example.com`,
    deliveryDisplay: `Delivery ${suffix}`,
  };
}

const PURCHASER = chainNames(randomSuffix());
const DELIVERY = chainNames(randomSuffix());
const GUEST = chainNames(randomSuffix());

/* Created-ID trackers, one per group — populated by buildChain, read by teardown */
interface ChainData {
  referrerId?: number;
  referrerUserId?: number;
  familyId?: number;
  secondFamilyId?: number;
  purchaserUserId?: number;
  deliveryUserId?: number;
}

const PURCHASER_DATA: ChainData = {};
const DELIVERY_DATA: ChainData = {};
const GUEST_DATA: ChainData = {};

/**
 * Set up a data chain: referrer → family → person → wishes, plus optional
 * extras. Populates `data` incrementally so teardown can clean up whatever
 * was created even if setup fails partway.
 */
async function buildChain(
  api: APIRequestContext,
  data: ChainData,
  n: ChainNames,
  opts: {
    createPurchaser?: boolean;
    createDelivery?: boolean;
    createEarlyFamily?: boolean;
    approveChain?: boolean;
    /** Handoff method for the family — only the delivery chain sets it. */
    deliveryMethod?: "pickup" | "delivery" | "other";
  },
): Promise<void> {
  // Create referrer with user
  const referrer = await createReferrerWithUser(api, {
    name: n.referrerName,
    familyLimit: 5,
    phoneNumber: "555-000-9999",
    email: n.referrerEmail,
    password: PASSWORD,
  });
  data.referrerId = referrer.referrerId;
  data.referrerUserId = referrer.userId;

  // Create family under the referrer
  const family = await createFamilyViaApi(api, referrer.referrerId, {
    familyName: n.familyName,
    familyWish: "A warm blanket for everyone",
    contactName: "Test Contact",
    phoneNumber: TEST_FAMILY_PHONE,
    address: TEST_FAMILY_ADDRESS,
    deliveryMethod: opts.deliveryMethod,
  });
  data.familyId = family.familyId;

  // Create a person with wishes
  await createPersonViaApi(api, family.familyId, {
    givenName: n.personName,
    role: "son",
    age: 7,
    wish: "Warm winter coat",
    size: "7",
    funWish: "LEGO set",
  });

  if (opts.createPurchaser) {
    // Create purchaser user
    const purchaserResp = await api.post("/api/admin/users", {
      data: {
        email: n.purchaserEmail,
        password: PASSWORD,
        role: "purchaser",
        display_name: n.purchaserDisplay,
      },
    });
    if (!purchaserResp.ok()) {
      throw new Error(`Purchaser user creation failed (${purchaserResp.status()})`);
    }
    const purchaserData = (await purchaserResp.json()) as { id: number };
    const purchaserId = purchaserData.id;
    data.purchaserUserId = purchaserId;

    // Assign the person's wishes to purchaser (family wishes are separate
    // rows now; scope to our family to avoid parallel-worker race conditions)
    const wishes = await listWishesViaApi(api, { purchased: "false", familyId: family.familyId });
    const wishIds = wishes.wishes.filter((w) => w.type !== "family").slice(0, 2).map((w) => w.id);
    if (wishIds.length === 0) {
      throw new Error("No unpurchased wishes found to assign — cannot test purchaser flow");
    }
    await batchAssignWishesViaApi(api, wishIds, purchaserId);
  }

  if (opts.createDelivery) {
    // Create delivery user
    const deliveryResp = await api.post("/api/admin/users", {
      data: {
        email: n.deliveryEmail,
        password: PASSWORD,
        role: "delivery",
        display_name: n.deliveryDisplay,
      },
    });
    if (!deliveryResp.ok()) {
      throw new Error(`Delivery user creation failed (${deliveryResp.status()})`);
    }
    const deliveryData = (await deliveryResp.json()) as { id: number };
    data.deliveryUserId = deliveryData.id;

    // Assign family to delivery person
    await assignFamiliesToDeliveryViaApi(api, [family.familyId], data.deliveryUserId);
  }

  if (opts.createEarlyFamily) {
    // Second family: wishes NOT fully reviewed (wish lock stays "family",
    // though the family itself is approved — admin-created ones auto-approve).
    // With a purchaser, one of its wishes is assigned — simulates early
    // purchasing before the review chain completes.
    const family2 = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: n.earlyFamilyName,
      familyWish: "Early family — not yet reviewed",
      contactName: "Early Contact",
      phoneNumber: "555-333-4444",
      address: "123 Early Street",
    });
    data.secondFamilyId = family2.familyId;

    await createPersonViaApi(api, family2.familyId, {
      givenName: n.earlyPersonName,
      role: "daughter",
      age: 9,
      wish: "Early practical wish",
      funWish: "Early fun wish",
    });

    if (opts.createPurchaser && data.purchaserUserId) {
      // (purchaserUserId is always set when createPurchaser — creation throws otherwise)
      const wishes2 = await listWishesViaApi(api, { purchased: "false", familyId: family2.familyId });
      const earlyWishIds = wishes2.wishes.filter((w) => w.type !== "family").slice(0, 1).map((w) => w.id);
      if (earlyWishIds.length === 0) {
        throw new Error("No person wishes found for second family — cannot test early-purchase link gating");
      }
      await batchAssignWishesViaApi(api, earlyWishIds, data.purchaserUserId);
    }
  }

  if (opts.approveChain) {
    // Approve the wish chain so family 1 is publicly visible
    await approveWishChain(api, family.familyId, n.referrerEmail, PASSWORD);
  }
}

/** Clean up a chain in reverse creation order (best-effort; helpers warn on non-2xx). */
async function teardownChain(api: APIRequestContext, data: ChainData): Promise<void> {
  if (data.secondFamilyId) {
    await deleteFamilyViaApi(api, data.secondFamilyId);
  }
  if (data.familyId) {
    await deleteFamilyViaApi(api, data.familyId);
  }
  if (data.referrerUserId) {
    await deleteUserViaApi(api, data.referrerUserId);
  }
  if (data.referrerId) {
    await deleteReferrerViaApi(api, data.referrerId);
  }
  if (data.purchaserUserId) {
    await deleteUserViaApi(api, data.purchaserUserId);
  }
  if (data.deliveryUserId) {
    await deleteUserViaApi(api, data.deliveryUserId);
  }
}

test.describe.serial("Role Downstream — purchaser assigned gifts", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    await buildChain(api, PURCHASER_DATA, PURCHASER, {
      createPurchaser: true,
      createEarlyFamily: true,
      approveChain: true,
    });
    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    await teardownChain(authed, PURCHASER_DATA);
    await authed.dispose();
  });

  test("purchaser page loads with assigned wishes", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    /* Login redirects to /dashboard — navigate to assigned gifts */
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("heading", { name: "Assigned Gifts" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("purchaser marks wish as purchased", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Filter to unpurchased
    const statusSelect = page.getByLabel("Purchased filter");
    await statusSelect.selectOption({ label: "Unpurchased" });
    await expect(page.getByRole("table")).toBeVisible();

    // Click Mark purchased on the first unpurchased wish (exact — the header
    // batch button's name starts with the same text)
    const markBtn = page.getByRole("button", { name: "Mark purchased", exact: true });
    if (await markBtn.count() > 0) {
      await markBtn.first().click();

      // Dialog opens
      await expect(page.getByText(/Mark wish for/)).toBeVisible({ timeout: 10_000 });

      // Fill purchased where and submit
      await page.getByLabel("Purchased Where").fill("E2E Test Store");
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "Mark purchased" }).click();

      // Success toast appears
      await expect(page.getByText("Wish marked as purchased")).toBeVisible({ timeout: 10_000 });
    }

    await context.close();
  });

  test("purchaser batch marks selected wishes as purchased", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Select the fun wish and the early family's practical wish — distinct
    // from the wish the single-mark test may consume, so the tests stay
    // independent under fullyParallel
    const funRow = page.getByRole("row").filter({ hasText: "LEGO set" });
    const earlyRow = page.getByRole("row").filter({ hasText: "Early practical wish" });
    await expect(funRow).toBeVisible({ timeout: 10_000 });
    await expect(earlyRow).toBeVisible();

    await funRow.getByRole("checkbox").check();
    await earlyRow.getByRole("checkbox").check();

    // Batch mark with a shared location
    await page.getByRole("button", { name: "Mark purchased (2)" }).click();
    await expect(page.getByRole("dialog")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Purchased Where").fill("E2E Batch Store");
    await page.getByRole("dialog").getByRole("button", { name: "Mark purchased" }).click();

    // Success toast
    await expect(page.getByText("2 wishes marked as purchased")).toBeVisible({ timeout: 10_000 });

    // Status filter follows: both rows now show the purchased checkmark
    const statusSelect = page.getByLabel("Purchased filter");
    await statusSelect.selectOption({ label: "Purchased" });
    await expect(funRow).toContainText("✓", { timeout: 10_000 });
    await expect(earlyRow).toContainText("✓");

    // ...and both are gone under "Unpurchased"
    await statusSelect.selectOption({ label: "Unpurchased" });
    await expect(funRow).toBeHidden({ timeout: 10_000 });
    await expect(earlyRow).toBeHidden();

    await context.close();
  });

  test("purchaser batch marks selected wishes received", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    const coatRow = page.getByRole("row").filter({ hasText: "Warm winter coat" });
    const legoRow = page.getByRole("row").filter({ hasText: "LEGO set" });
    await expect(coatRow).toBeVisible({ timeout: 10_000 });

    await coatRow.getByRole("checkbox").check();
    await legoRow.getByRole("checkbox").check();

    await page.getByRole("button", { name: "Mark received (2)" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    // The picker is pre-filled with today; back-date it so the assertion proves
    // the entered day (not the default) is what reaches the server
    await dialog.getByLabel("Received At", { exact: true }).fill(RECEIVED_AT);
    await dialog.getByRole("button", { name: "Mark received" }).click();

    await expect(page.getByText("2 wishes marked as received")).toBeVisible({ timeout: 10_000 });

    // The Received At column is hidden by default — reveal it to read the date
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Received At", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();

    const receivedDay = formatDay(RECEIVED_AT);
    await expect(await cellUnder(page, coatRow, "Received At")).toContainText(receivedDay, { timeout: 10_000 });
    await expect(await cellUnder(page, legoRow, "Received At")).toContainText(receivedDay);

    await context.close();
  });

  test("purchaser unmarks a purchased wish", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    const coatRow = page.getByRole("row").filter({ hasText: "Warm winter coat" });
    await expect(coatRow).toBeVisible({ timeout: 10_000 });

    // The single-mark test (earlier in this serial group) bought the first
    // unpurchased row — the coat — so the undo has a purchased row
    const unmarkBtn = coatRow.getByRole("button", { name: "Unmark purchased" });
    await expect(unmarkBtn).toBeVisible({ timeout: 10_000 });

    // Click the undo and confirm in the confirmation dialog
    await unmarkBtn.click();
    await expect(page.getByRole("alertdialog")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("alertdialog").getByRole("button", { name: "Yes, unmark" }).click();

    // Success toast; the row goes back to the mark button
    await expect(page.getByText("Wish unmarked as purchased")).toBeVisible({ timeout: 10_000 });
    await expect(coatRow.getByRole("button", { name: "Mark purchased" })).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  test("purchaser sees family link to wishlist only when admin-locked", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // The Family column is hidden by default (a subset of the wish display_id)
    // — reveal it via Table settings to check the cell's link gating.
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Family", { exact: true }).check();
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("columnheader", { name: "Family", exact: true })).toBeVisible({ timeout: 10_000 });

    // Rows are identified by exact person-name cell (family display_id is dynamic)
    const approvedRows = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: new RegExp(`^${PURCHASER.personName}$`) }) });
    await expect(approvedRows.first()).toBeVisible({ timeout: 10_000 });
    // Every row's family cell shows the display_id and links to the public wishlist page
    const approvedLinks = approvedRows.getByRole("link");
    await expect(approvedLinks).toHaveCount(await approvedRows.count());
    await expect(approvedLinks.first()).toHaveText(/^\d+(?:-\d+)*$/);

    // Not admin-locked — display_id is plain text, no link (public page would 403: not fully approved)
    const earlyRows = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: new RegExp(`^${PURCHASER.earlyPersonName}$`) }) });
    await expect(earlyRows.first()).toBeVisible({ timeout: 10_000 });
    await expect(earlyRows.getByRole("link")).toHaveCount(0);
    // Exactly one cell per row carries the display_id
    await expect(earlyRows.first().getByRole("cell").filter({ hasText: /^\d+(?:-\d+)*$/ })).toHaveCount(1);

    await context.close();
  });

  test("purchaser per-column filter narrows the table", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    const legoRow = page.getByRole("row").filter({ hasText: "LEGO set" });
    const coatRow = page.getByRole("row").filter({ hasText: "Warm winter coat" });
    await expect(legoRow).toBeVisible({ timeout: 10_000 });

    // The Description column's filter input narrows to the matching row
    // (1s debounce — the hidden assertion waits through it)
    await page.getByLabel("Filter by Description").fill("LEGO set");
    await expect(legoRow).toBeVisible();
    await expect(coatRow).toBeHidden({ timeout: 10_000 });

    // No Family filter on the purchaser page (responses carry no family PII)
    expect(await page.getByLabel("Filter by Family").count()).toBe(0);

    await context.close();
  });

  test("purchaser sees non-PII context columns but never family PII", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // Table settings offers the non-PII context columns…
    const newLabels = ["Role", "Age", "Person Note", "Bio", "Cash Only", "Family Approval", "Pickup Window", "Created"];
    await page.getByRole("button", { name: "Table settings" }).click();
    for (const label of newLabels) {
      await expect(page.getByLabel(label, { exact: true })).toBeVisible({ timeout: 10_000 });
    }
    // …and never family PII, referrer identity, or the assignee (always self)
    for (const label of ["Contact", "Phone", "Address", "Referrer", "Referrer Phone", "Referrer Notes", "Assigned To"]) {
      expect(await page.getByLabel(label, { exact: true }).count()).toBe(0);
    }
    for (const label of ["Role", "Age", "Family Approval", "Pickup Window", "Created"]) {
      await page.getByLabel(label, { exact: true }).check();
    }
    await page.getByRole("button", { name: "Apply", exact: true }).click();

    // Cells render from the non-PII response fields: the main family is
    // fully approved, its child is a 7-year-old son, and the referrer has
    // no pickup window ("—"); the created date is set (no placeholder)
    const coatRow = page.getByRole("row").filter({ hasText: "Warm winter coat" });
    await expect(coatRow.getByText("Son", { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(coatRow.getByText("Fully approved")).toBeVisible();
    // Address the pickup cell by column position — the row carries other
    // "—" cells (Color, Purchased), so a generic "some cell is —" check
    // would not catch a pickup-window regression
    const headers = page.locator("thead th[draggable]");
    const pickupIndex = (await headers.allTextContents()).findIndex((t) => t.trim().startsWith("Pickup Window"));
    // The row's first cell is the selection checkbox, so data cells are offset by one
    await expect(coatRow.getByRole("cell").nth(pickupIndex + 1)).toHaveText("—");

    // Age per-column filter (exact whole-value): the age-7 rows stay, the
    // age-9 early-family row drops
    await page.getByLabel("Filter by Age").fill("7");
    await expect(coatRow).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("row").filter({ hasText: "LEGO set" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Early practical wish" })).toBeHidden();

    await context.close();
  });

  test("purchaser header click cycles sort asc → desc → clear", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    const sortBtn = page.getByRole("button", { name: "Sort by Description" });
    const yOf = (text: string) =>
      page
        .getByRole("row")
        .filter({ hasText: text })
        .first()
        .boundingBox()
        .then((box) => box!.y);

    // "Early practical wish" sorts before "Warm winter coat"
    await sortBtn.click();
    await expect(sortBtn).toContainText("↑");
    await expect.poll(async () => (await yOf("Early practical wish")) < (await yOf("Warm winter coat"))).toBe(true);

    // Descending reverses the two rows
    await sortBtn.click();
    await expect(sortBtn).toContainText("↓");
    await expect.poll(async () => (await yOf("Warm winter coat")) < (await yOf("Early practical wish"))).toBe(true);

    // Third click clears the sort — arrow reverts to the idle ⇅, grouped default returns
    await sortBtn.click();
    await expect(sortBtn).not.toContainText(/↑|↓/);

    await context.close();
  });

  test("purchaser drag reorders columns, order persists across reload, reset restores default", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(PURCHASER.purchaserEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/purchaser/assigned-gifts");
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    // No storageState here — a fresh context starts with empty localStorage,
    // so the default layout holds without a Table settings reset (the Family
    // column is hidden by default on the purchaser page). Sortable headers
    // carry the idle ⇅ arrow glyph in their text.
    const headers = page.locator("thead th[draggable]");
    await expect(headers).toHaveText(
      ["ID", "Person⇅", "Type⇅", "Description⇅", "Size⇅", "Color⇅", "Purchased⇅"],
      { timeout: 10_000 }
    );

    // Drag "Color" onto the left edge of "Size" → before it. The drag must
    // start in the cell's padding — starting inside the sort button or
    // filter input is ignored.
    await headers.filter({ hasText: /^Color/ }).dragTo(headers.filter({ hasText: /^Size/ }), {
      sourcePosition: { x: 2, y: 2 },
      targetPosition: { x: 4, y: 8 },
    });

    await expect(headers).toHaveText(["ID", "Person⇅", "Type⇅", "Description⇅", "Color⇅", "Size⇅", "Purchased⇅"]);

    // The custom order survives a reload (persisted in localStorage).
    await page.reload({ waitUntil: "networkidle" });
    await expect(headers).toHaveText(["ID", "Person⇅", "Type⇅", "Description⇅", "Color⇅", "Size⇅", "Purchased⇅"]);

    // "Reset order" appears only when the order is customized, and restores.
    const resetOrder = page.getByRole("button", { name: "Reset order" });
    await expect(resetOrder).toBeVisible();
    await resetOrder.click();
    await expect(headers).toHaveText(["ID", "Person⇅", "Type⇅", "Description⇅", "Size⇅", "Color⇅", "Purchased⇅"]);
    await expect(resetOrder).not.toBeVisible();

    await context.close();
  });
});

test.describe.serial("Role Downstream — delivery", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    await buildChain(api, DELIVERY_DATA, DELIVERY, {
      createDelivery: true,
      deliveryMethod: DELIVERY_METHOD,
    });
    /* Second verified family under the same referrer — for the batch
       delivery-slip print test (teardownChain deletes secondFamilyId) */
    const second = await createFamilyViaApi(api, DELIVERY_DATA.referrerId!, {
      familyName: `${DELIVERY.familyName} (Second)`,
      familyWish: "A warm blanket for everyone",
      contactName: "Second Contact",
      phoneNumber: "555-222-3333",
      address: "789 Second Avenue",
    });
    DELIVERY_DATA.secondFamilyId = second.familyId;
    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    await teardownChain(authed, DELIVERY_DATA);
    await authed.dispose();
  });

  test("delivery page loads with assigned families", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(DELIVERY.deliveryEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    /* Login redirects to /dashboard — navigate to delivery dashboard */
    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/delivery");
    await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Assigned Families" })).toBeVisible();

    // The family card carries the delivery method the admin set, labelled like the slip's line
    await expect(page.getByText(`Method: ${DELIVERY_METHOD_LABEL}`)).toBeVisible({ timeout: 10_000 });

    await context.close();
  });

  // Delivery slip tests (PII intentionally shown to the driver)

  test("delivery slip page shows family name, address, and phone for the assigned family", async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(DELIVERY.deliveryEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/delivery/delivery-slips");

    // Only our assigned family is shown, with the PII the driver needs
    const card = page.locator(".delivery-slip-card").filter({ hasText: DELIVERY.familyName });
    await expect(card).toHaveCount(1, { timeout: 10_000 });
    await expect(card).toContainText(TEST_FAMILY_ADDRESS);
    await expect(card).toContainText(TEST_FAMILY_PHONE);
    // …and the total gift count (one child: practical + fun, plus the family wish)
    await expect(card).toContainText("Gifts: 3");
    // …and the handoff method, so the driver knows whether to drive or wait
    await expect(card).toContainText(`Method: ${DELIVERY_METHOD_LABEL}`);

    await context.close();
  });

  test("delivery slip size defaults to compact and full fills the page", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/login");
    await page.getByLabel("Email").fill(DELIVERY.deliveryEmail);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await page.waitForURL(/\/dashboard/, { timeout: 15_000 });
    await page.goto("/delivery/delivery-slips");

    const card = page.locator(".delivery-slip-card").filter({ hasText: DELIVERY.familyName });
    await expect(card).toHaveCount(1, { timeout: 10_000 });

    const sizeSelect = page.getByLabel("Slip size");
    await expect(sizeSelect).toHaveValue("compact");
    await expect(page.locator(".delivery-slip-list")).toHaveClass(/delivery-slip-list--compact/);

    await sizeSelect.selectOption("full");

    await expect(page.locator(".delivery-slip-list")).toHaveClass(/delivery-slip-list--full/);
    // One column, stretched to the full width, even though the single card
    // would fit in a multi-column row
    expect(
      await page.locator(".delivery-slip-list").evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length),
    ).toBe(1);
    expect(
      await card.evaluate((el) => el.getBoundingClientRect().width / el.parentElement!.getBoundingClientRect().width),
    ).toBeCloseTo(1, 2);
    expect(await card.locator(".delivery-slip-family-id").evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(48);
    await expect(card).toHaveCount(1);

    // Print: the card stretches to (just under) a full page height, and the
    // sole card — also the last — must not force a blank trailing page
    await page.emulateMedia({ media: "print" });
    expect(await card.evaluate((el) => getComputedStyle(el).breakAfter)).toBe("auto");
    expect(await card.evaluate((el) => parseFloat(getComputedStyle(el).minHeight))).toBeGreaterThanOrEqual(980);

    await context.close();
  });

  test("admin opens the delivery slip from a family row action", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible({ timeout: 10_000 });

    // The family list accumulates data from every test in the suite — narrow
    // it to ours with the page's search box (1s debounce) instead of
    // paginating through the whole table.
    await page.getByLabel("Search families and people").fill(DELIVERY.familyName);
    const row = page.getByRole("row").filter({ hasText: DELIVERY.familyName });
    await expect(row.first()).toBeVisible({ timeout: 15_000 });
    await row.first().getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "View delivery slip" }).click();

    await page.waitForURL(/\/admin\/delivery-slips\?family_ids=\d+/, { timeout: 10_000 });
    const card = page.locator(".delivery-slip-card").filter({ hasText: DELIVERY.familyName });
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card).toContainText(TEST_FAMILY_ADDRESS);
    await expect(card).toContainText(TEST_FAMILY_PHONE);
    await expect(card).toContainText("Gifts: 3");
    await expect(card).toContainText(`Method: ${DELIVERY_METHOD_LABEL}`);

    await context.close();
  });

  test("admin bulk action opens delivery slips filtered to the checked families", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible({ timeout: 10_000 });

    /* The family list accumulates data from every test in the suite — narrow
       it to ours with the page's search box (1s debounce). Both families'
       names start with DELIVERY.familyName. */
    await page.getByLabel("Search families and people").fill(DELIVERY.familyName);
    await page.getByRole("checkbox", { name: `Select ${DELIVERY.familyName}`, exact: true }).check({ timeout: 15_000 });
    await page.getByRole("checkbox", { name: `Select ${DELIVERY.familyName} (Second)`, exact: true }).check();
    await page.getByRole("button", { name: "Print delivery slips (2)" }).click();

    await page.waitForURL(
      new RegExp(`/admin/delivery-slips\\?family_ids=${DELIVERY_DATA.familyId},${DELIVERY_DATA.secondFamilyId}`),
      { timeout: 10_000 },
    );

    /* Exactly the two selected families' slips */
    const firstCard = page.locator(".delivery-slip-card").filter({ hasText: DELIVERY.familyName });
    await expect(firstCard).toHaveCount(2, { timeout: 10_000 });
    await expect(firstCard.first()).toContainText(TEST_FAMILY_ADDRESS);
    await expect(firstCard.last()).toContainText("789 Second Avenue");
    await expect(page.locator(".delivery-slip-card")).toHaveCount(2);
    await expect(page.getByRole("button", { name: /Print/ })).toBeVisible();

    await context.close();
  });

  test("admin scope selector filters which delivery slips are shown", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/delivery-slips");

    const scopeSelect = page.getByLabel("Scope");
    const ourCard = page.locator(".delivery-slip-card").filter({ hasText: DELIVERY.familyName });

    // Everyone (default) — the assigned family is shown
    await expect(scopeSelect).toHaveValue("all");
    await expect(ourCard.first()).toBeVisible({ timeout: 10_000 });

    // Assigned (to anyone) — still shown
    await scopeSelect.selectOption("assigned");
    await expect(ourCard.first()).toBeVisible({ timeout: 10_000 });

    // Assigned (to specific person) — the list is withheld until a person
    // is picked, then picking our delivery user shows it again
    await scopeSelect.selectOption("specific");
    await expect(ourCard).toHaveCount(0, { timeout: 10_000 });
    const personSelect = page.getByLabel("Delivery person");
    await personSelect.selectOption({ label: DELIVERY.deliveryDisplay });
    await expect(ourCard.first()).toBeVisible({ timeout: 10_000 });

    // Unassigned — our family has a delivery person, so it disappears
    await scopeSelect.selectOption("unassigned");
    await expect(ourCard).toHaveCount(0, { timeout: 10_000 });

    await context.close();
  });

  test("admin slip size full fills every page and breaks after every card but the last", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/delivery-slips");

    const ourCard = page.locator(".delivery-slip-card").filter({ hasText: DELIVERY.familyName });
    await expect(ourCard.first()).toBeVisible({ timeout: 10_000 });

    const sizeSelect = page.getByLabel("Slip size");
    await expect(sizeSelect).toHaveValue("compact");

    await sizeSelect.selectOption("full");

    await expect(page.locator(".delivery-slip-list")).toHaveClass(/delivery-slip-list--full/);
    await expect(ourCard.first()).toBeVisible();
    // Full-width cards, not narrow max-content columns
    expect(
      await ourCard.first().evaluate((el) => el.getBoundingClientRect().width / el.parentElement!.getBoundingClientRect().width),
    ).toBeCloseTo(1, 2);

    // Print media: one family per page, filling it — every card but the last
    // breaks after itself, and the last does not force a blank trailing page
    await page.emulateMedia({ media: "print" });
    const cards = page.locator(".delivery-slip-card");
    const count = await cards.count();
    expect(count).toBeGreaterThanOrEqual(2);
    for (let i = 0; i < count; i++) {
      expect(await cards.nth(i).evaluate((el) => getComputedStyle(el).breakAfter)).toBe(i < count - 1 ? "page" : "auto");
      expect(await cards.nth(i).evaluate((el) => parseFloat(getComputedStyle(el).minHeight))).toBeGreaterThanOrEqual(980);
    }

    await context.close();
  });
});

test.describe.serial("Role Downstream — public wish list", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);
    await buildChain(api, GUEST_DATA, GUEST, {
      createEarlyFamily: true,
      approveChain: true,
    });
    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    await teardownChain(authed, GUEST_DATA);
    await authed.dispose();
  });

  test("guest can view a family wish list", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto(`/families/${GUEST_DATA.familyId}/wish-list`);

    /* Page heading shows the labeled display ID (numeric, e.g. "Family ID: 2-3") */
    await expect(
      page.getByRole("heading", { name: /^Family ID: \d+(?:-\d+)*$/ }),
    ).toBeVisible({ timeout: 10_000 });

    /* Family wish card is visible */
    await expect(page.getByText("A warm blanket for everyone")).toBeVisible();

    /* People table shows the child and their wishes */
    await expect(page.getByRole("table")).toContainText(GUEST.personName);
    await expect(page.getByRole("table")).toContainText("Warm winter coat");
    await expect(page.getByRole("table")).toContainText("LEGO set");

    await context.close();
  });

  test("guest sees 404 detail for non-existent family", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    await page.goto("/families/99999/wish-list");

    await expect(page.getByRole("heading", { name: "Unable to Load Wish List" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText("Family not found")).toBeVisible();

    await context.close();
  });

  test("guest sees 403 for non-admin-locked family wish list", async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();

    if (!GUEST_DATA.secondFamilyId) {
      throw new Error("Missing second family ID — cannot verify non-admin-locked 403");
    }

    await page.goto(`/families/${GUEST_DATA.secondFamilyId}/wish-list`);

    await expect(page.getByRole("heading", { name: "Unable to Load Wish List" })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText("This family hasn't been fully approved yet.")).toBeVisible();

    await context.close();
  });
});
