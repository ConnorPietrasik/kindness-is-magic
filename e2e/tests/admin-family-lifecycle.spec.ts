/**
 * Admin Family Lifecycle — create, edit, soft-delete, deleted tab, restore, cascade-delete people,
 * display IDs, fully approve, bulk delivery assignment, and the delivery method.
 *
 * Self-contained: creates families via the admin UI so they are guaranteed to appear in the table.
 * Uses unique suffixes so parallel workers never collide on shared CSV data.
 *
 * When checking the Deleted tab, navigates through paginated pages to find the
 * target record — accumulated soft-deleted records from prior runs can push new
 * records off the first page.
 */
import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { createFamilyViaApi, deleteFamilyViaApi, deleteUserViaApi, listReferrersViaApi, loginViaApi } from "../helpers/api";
import { findRowInTable } from "../helpers/assertions";

/** Open the kebab-menu dropdown and click a menu item by label. */
async function clickAction(page: Page, row: Locator, actionLabel: string) {
  await row.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: actionLabel }).click();
}

// ── Delete / Restore test ──────────────────────────────────────────────────

const DELETE_RESTORE_FAMILY = `E2E DR ${Math.random().toString(36).slice(2, 8)}`;
let drFamilyId: number | undefined;

test.describe.serial("Admin Family Lifecycle — delete/restore", () => {
  test.afterAll(async ({ request }) => {
    if (drFamilyId) {
      const authed = await loginViaApi(request);
      await deleteFamilyViaApi(authed, drFamilyId);
      await authed.dispose();
    }
  });

  test("admin deletes a family, sees it in Deleted tab, restores it back to Active", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    /* Create the family via UI */
    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Active", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "+ Add family" }).click();
    await expect(page.getByLabel("Referrer")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Referrer").selectOption({ index: 1 });
    await page.getByLabel("Family Name", { exact: true }).fill(DELETE_RESTORE_FAMILY);
    await page.getByLabel("Contact Name", { exact: true }).fill("DR Contact");
    await page.getByLabel("Family Wish", { exact: true }).fill("DR wish");
    await page.getByLabel("Address", { exact: true }).fill("none");
    await page.getByLabel("Phone Number", { exact: true }).fill("5551234567");
    await page.getByRole("button", { name: "Create" }).click();

    /* Find the new family in the table (may need to paginate) */
    const familyRow = (await findRowInTable(page, DELETE_RESTORE_FAMILY, { maxPages: 20 }))!;
    expect(familyRow).not.toBeNull();
    /* Capture DB id from data-id for afterAll cleanup */
    const rawId = await familyRow.getAttribute("data-id");
    if (rawId) drFamilyId = parseInt(rawId, 10);

    /* Delete the family via UI */
    await clickAction(page, familyRow, "Delete");
    await page.getByRole("button", { name: "Yes, delete" }).click();

    /* Verify it's gone from the Active view */
    await expect(page.getByText(DELETE_RESTORE_FAMILY)).not.toBeVisible();

    /* Switch to the Deleted tab */
    await page.getByRole("tab", { name: "Deleted", exact: true }).click();
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    /* Find the family in the Deleted tab (may need to paginate) */
    const deletedRow = await findRowInTable(page, DELETE_RESTORE_FAMILY);
    expect(deletedRow).not.toBeNull();

    /* Verify DELETED display_id is shown */
    await expect(deletedRow!).toContainText("DELETED");

    /* Restore the family */
    await (deletedRow! as Locator).getByRole("button", { name: "Restore" }).click();
    await page.getByRole("button", { name: "Yes, restore" }).click();

    /* Switch back to Active tab */
    await page.getByRole("tab", { name: "Active", exact: true }).click();

    /* Verify the family is back in the Active view (may need to paginate) */
    const restoredRow = await findRowInTable(page, DELETE_RESTORE_FAMILY);
    expect(restoredRow).not.toBeNull();

    /* Verify it's no longer in the Deleted tab */
    await page.getByRole("tab", { name: "Deleted", exact: true }).click();
    await expect(page.getByText(DELETE_RESTORE_FAMILY)).not.toBeVisible();

    await context.close();
  });
});

// ── Cascade-delete test ────────────────────────────────────────────────────

let cascadeFamilyId: number | undefined;

test.describe.serial("Admin Family Lifecycle — cascade delete", () => {
  test.afterAll(async ({ request }) => {
    // Deleting the family cascade-deletes its person (as the test verifies).
    if (cascadeFamilyId) {
      const authed = await loginViaApi(request);
      await deleteFamilyViaApi(authed, cascadeFamilyId);
      await authed.dispose();
    }
  });

  test("deleting a family cascade-deletes its people into the Deleted tab", async ({ browser }) => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const familyName = `E2E Cascade Family ${suffix}`;
    const personName = `Cascade Person ${suffix}`;

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    /* Create the family on the Active tab */
    await page.goto("/admin/families");
    await page.getByRole("tab", { name: "Active", exact: true }).click();

    await page.getByRole("button", { name: "+ Add family" }).click();
    await expect(page.getByLabel("Referrer")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Referrer").selectOption({ index: 1 });
    await page.getByLabel("Family Name", { exact: true }).fill(familyName);
    await page.getByLabel("Contact Name", { exact: true }).fill("Cascade Contact");
    await page.getByLabel("Family Wish", { exact: true }).fill("Cascade wish");
    await page.getByLabel("Address", { exact: true }).fill("none");
    await page.getByLabel("Phone Number", { exact: true }).fill("5551234567");
    await page.getByRole("button", { name: "Create" }).click();

    /* Find the new family (may need to paginate) */
    const familyRow = (await findRowInTable(page, familyName))!;
    expect(familyRow).not.toBeNull();
    /* Capture DB id from data-id for afterAll cleanup */
    const rawId = await familyRow.getAttribute("data-id");
    if (rawId) cascadeFamilyId = parseInt(rawId, 10);

    /* Navigate to the family's people page and add a person */
    await familyRow.getByRole("link", { name: "Manage" }).click();
    await expect(page.getByRole("heading", { name: "Family & People" })).toBeVisible({
      timeout: 10_000,
    });

    await page.getByRole("button", { name: "+ Add person" }).click();
    await page.getByLabel("Given Name").fill(personName);
    await page.getByLabel("Age").fill("5");
    await page.getByLabel("Role").selectOption("son");
    await expect(page.getByLabel("Practical Wish")).toBeVisible({ timeout: 5_000 });
    await page.getByLabel("Practical Wish").fill("A coat");
    await page.getByLabel("Size (if clothing requested)").fill("M");
    await page.getByLabel("Color").fill("Red");
    await page.getByLabel("Fun Wish").fill("A toy");
    await page.getByRole("button", { name: "Create" }).click();
    await expect(page.getByRole("table")).toContainText(personName, { timeout: 10_000 });

    /* Go back to families and delete the family */
    await page.goto("/admin/families");
    await page.getByRole("tab", { name: "Active", exact: true }).click();

    const familyRowActive = (await findRowInTable(page, familyName))!;
    expect(familyRowActive).not.toBeNull();
    await clickAction(page, familyRowActive as Locator, "Delete");
    await page.getByRole("button", { name: "Yes, delete" }).click();

    /* Navigate to the people page and check the Deleted tab */
    await page.goto("/admin/people");
    await page.getByRole("tab", { name: "Deleted", exact: true }).click();
    await expect(page.getByRole("table")).toBeVisible({ timeout: 10_000 });

    /* Find the cascade-deleted person (may need to paginate) */
    const personRowDeleted = await findRowInTable(page, personName);
    expect(personRowDeleted).not.toBeNull();

    await expect(personRowDeleted! as Locator).toContainText("DELETED");

    /* Restore via the person (family is deleted, so this chains to family restore) */
    await (personRowDeleted! as Locator).getByRole("button", { name: "Restore" }).click();
    await page.getByRole("button", { name: "Yes, restore" }).click();
    await page.getByRole("button", { name: "Yes, restore family" }).click({ timeout: 10_000 });

    await context.close();
  });
});

// ── Display IDs test (uses CSV-seeded data — read-only, safe for parallel) ──

test.describe("Admin Family Lifecycle — display IDs", () => {
  test("display IDs are shown in family and people tables", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/referrers");
    await expect(page.getByRole("heading", { name: "Manage Referrers" })).toBeVisible();

    const sarahRow = page.getByRole("row").filter({ hasText: "Sarah Chen" });
    await sarahRow.getByRole("link", { name: "Manage" }).click();
    await expect(page.getByText("The Williams Family")).toBeVisible({ timeout: 10_000 });

    const firstFamilyRow = page.getByRole("row").filter({ hasText: "The Williams Family" });
    const idCell = firstFamilyRow.getByRole("cell").first();
    const idText = (await idCell.textContent())?.trim();
    expect(idText).toMatch(/^\d+$/);
    expect(parseInt(idText!, 10)).toBeLessThan(100);

    await context.close();
  });
});

// ── Fully-approve test (creates its own family via UI) ─────────────────────

const FULLY_APPROVE_FAMILY = `E2E FA ${Math.random().toString(36).slice(2, 8)}`;
let faFamilyId: number | undefined;
let fapFamilyId: number | undefined;

test.describe.serial("Admin Family Lifecycle — fully approve", () => {
  test.afterAll(async ({ request }) => {
    if (faFamilyId || fapFamilyId) {
      const authed = await loginViaApi(request);
      if (faFamilyId) await deleteFamilyViaApi(authed, faFamilyId);
      if (fapFamilyId) await deleteFamilyViaApi(authed, fapFamilyId);
      await authed.dispose();
    }
  });

  test("admin fully approves a family at lock=family via UI", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    /* Create the family via UI */
    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();

    await page.getByRole("button", { name: "+ Add family" }).click();
    await expect(page.getByLabel("Referrer")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Referrer").selectOption({ index: 1 });
    await page.getByLabel("Family Name", { exact: true }).fill(FULLY_APPROVE_FAMILY);
    await page.getByLabel("Contact Name", { exact: true }).fill("FA Contact");
    await page.getByLabel("Family Wish", { exact: true }).fill("FA wish");
    await page.getByLabel("Address", { exact: true }).fill("none");
    await page.getByLabel("Phone Number", { exact: true }).fill("5551234567");
    await page.getByRole("button", { name: "Create" }).click();

    /* Find our test family row (may need to paginate) */
    const row = (await findRowInTable(page, FULLY_APPROVE_FAMILY))!;
    expect(row).not.toBeNull();
    /* Capture DB id from data-id for afterAll cleanup */
    const rawId = await row.getAttribute("data-id");
    if (rawId) faFamilyId = parseInt(rawId, 10);

    /* Verify "Fully approve" is in the kebab menu */
    await row.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Fully approve" })).toBeVisible();
    await page.keyboard.press("Escape");

    /* Click "Fully approve" */
    await clickAction(page, row, "Fully approve");

    /* Confirm in the dialog */
    await expect(page.getByText("Fully approve family")).toBeVisible();
    await expect(page.getByText("skipping referrer review")).toBeVisible();
    await page.getByRole("button", { name: "Yes, fully approve" }).click();

    /* Verify success toast */
    await expect(page.getByText("Family fully approved and visible to donors")).toBeVisible({
      timeout: 10_000,
    });

    /* Verify row turns green (bg-emerald-50 class) */
    const approvedRow = (await findRowInTable(page, FULLY_APPROVE_FAMILY))!;
    await expect(approvedRow as Locator).toHaveAttribute("class", /bg-emerald-50/);

    /* Verify "Fully approve" is no longer in the menu (already at admin lock) */
    await approvedRow.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem", { name: "Fully approve" })).not.toBeVisible();
    /* "Unapprove" should appear instead (lock !== family) */
    await expect(page.getByRole("menuitem", { name: "Unapprove" })).toBeVisible();
    await page.keyboard.press("Escape");

    await context.close();
  });

  test("admin fully approves a family from the Family & People page", async ({ browser }) => {
    const familyName = `E2E FAP ${Math.random().toString(36).slice(2, 8)}`;
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    /* Create the family via UI */
    await page.goto("/admin/families");
    await expect(page.getByRole("heading", { name: "Manage Families" })).toBeVisible();

    await page.getByRole("button", { name: "+ Add family" }).click();
    await expect(page.getByLabel("Referrer")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Referrer").selectOption({ index: 1 });
    await page.getByLabel("Family Name", { exact: true }).fill(familyName);
    await page.getByLabel("Contact Name", { exact: true }).fill("FAP Contact");
    await page.getByLabel("Family Wish", { exact: true }).fill("FAP wish");
    await page.getByLabel("Address", { exact: true }).fill("none");
    await page.getByLabel("Phone Number", { exact: true }).fill("5551234567");
    await page.getByRole("button", { name: "Create" }).click();

    /* Open the family's Family & People page via Manage */
    const row = (await findRowInTable(page, familyName))!;
    /* Capture DB id from data-id for afterAll cleanup */
    const rawId = await row.getAttribute("data-id");
    if (rawId) fapFamilyId = parseInt(rawId, 10);
    await row.getByRole("link", { name: "Manage" }).click();
    await expect(page.getByRole("heading", { name: "Family & People" })).toBeVisible();

    /* Fully approve button appears in the family card header */
    const approveButton = page.getByRole("button", { name: "Fully approve" });
    await expect(approveButton).toBeVisible({ timeout: 10_000 });
    await approveButton.click();

    /* Confirm in the dialog */
    await expect(page.getByText("Fully approve family")).toBeVisible();
    await page.getByRole("button", { name: "Yes, fully approve" }).click();

    /* Verify success toast */
    await expect(page.getByText("Family fully approved and visible to donors")).toBeVisible({
      timeout: 10_000,
    });

    /* After approval the button is gone and the View wish list link appears */
    await expect(approveButton).toBeHidden();
    await expect(page.getByRole("link", { name: "View wish list" })).toBeVisible();

    await context.close();
  });
});

// ── Bulk delivery assignment (families created via API) ────────────────────

const BULK_DELIVERY_SUFFIX = Math.random().toString(36).slice(2, 8);
// Both names share the searchable prefix below — the list search is a plain
// substring match, so one term narrows the table to exactly these two rows.
const BULK_FAMILY_A = `E2E Bulk ${BULK_DELIVERY_SUFFIX} A`;
const BULK_FAMILY_B = `E2E Bulk ${BULK_DELIVERY_SUFFIX} B`;
// This spec's own driver, so the picker has a known option instead of whatever the CSV seeded.
const BULK_DRIVER_EMAIL = `bulk-driver-${BULK_DELIVERY_SUFFIX}@example.com`;
const PASSWORD = "Password123!";
let bulkFamilyIds: number[] = [];
let bulkDeliveryUserId: number | null = null;

test.describe.serial("Admin Family Lifecycle — bulk delivery assignment", () => {
  test.afterAll(async ({ request }) => {
    if (bulkFamilyIds.length > 0 || bulkDeliveryUserId != null) {
      const authed = await loginViaApi(request);
      for (const id of bulkFamilyIds) await deleteFamilyViaApi(authed, id);
      if (bulkDeliveryUserId != null) await deleteUserViaApi(authed, bulkDeliveryUserId);
      await authed.dispose();
    }
  });

  test("admin assigns several families to one delivery person, then clears them", async ({ browser, request }) => {
    const api = await loginViaApi(request);
    const { referrers } = await listReferrersViaApi(api);

    const userResp = await api.post("/api/admin/users", {
      data: {
        email: BULK_DRIVER_EMAIL,
        password: PASSWORD,
        role: "delivery",
        display_name: `Bulk Driver ${BULK_DELIVERY_SUFFIX}`,
      },
    });
    if (!userResp.ok()) {
      throw new Error(`delivery user creation failed (${userResp.status()}): ${await userResp.text()}`);
    }
    bulkDeliveryUserId = ((await userResp.json()) as { id: number }).id;
    const deliveryUserId = bulkDeliveryUserId;

    for (const familyName of [BULK_FAMILY_A, BULK_FAMILY_B]) {
      const { familyId } = await createFamilyViaApi(api, referrers[0]!.id, {
        familyName,
        familyWish: "Bulk wish",
        contactName: "Bulk Contact",
        phoneNumber: "5551234567",
        address: "none",
      });
      bulkFamilyIds.push(familyId);
    }
    await api.dispose();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    /* One search term matches both families (shared prefix), so the selection is two rows */
    await page.goto("/admin/families");
    await page.getByLabel("Search families and people").fill(`E2E Bulk ${BULK_DELIVERY_SUFFIX}`);
    const rowA = page.getByRole("row").filter({ hasText: BULK_FAMILY_A });
    const rowB = page.getByRole("row").filter({ hasText: BULK_FAMILY_B });
    await expect(rowA.first()).toBeVisible({ timeout: 15_000 });
    await expect(rowB.first()).toBeVisible({ timeout: 15_000 });

    /* Check both rows and assign them in one request */
    await page.getByRole("checkbox", { name: `Select ${BULK_FAMILY_A}` }).check();
    await page.getByRole("checkbox", { name: `Select ${BULK_FAMILY_B}` }).check();
    await page.getByRole("button", { name: "Assign delivery person (2)" }).click();

    await expect(page.getByRole("dialog")).toContainText("Assign 2 families");
    await page.getByLabel("Delivery person").selectOption(String(deliveryUserId));
    // Scoped to the dialog — the bulk bar's button also starts with "Assign"
    await page.getByRole("dialog").getByRole("button", { name: "Assign", exact: true }).click();

    await expect(page.getByText("2 families assigned")).toBeVisible({ timeout: 10_000 });

    /* The slips page is the read-back: both families now sit under this person */
    await page.goto("/admin/delivery-slips");
    await page.getByLabel("Scope").selectOption("specific");
    await page.getByLabel("Delivery person").selectOption(String(deliveryUserId));
    await expect(page.locator(".delivery-slip-card").filter({ hasText: BULK_FAMILY_A })).toHaveCount(1, {
      timeout: 10_000,
    });
    await expect(page.locator(".delivery-slip-card").filter({ hasText: BULK_FAMILY_B })).toHaveCount(1);

    /* Clearing the selection unassigns both — the same dialog, value 0 */
    await page.goto("/admin/families");
    await page.getByLabel("Search families and people").fill(`E2E Bulk ${BULK_DELIVERY_SUFFIX}`);
    await expect(rowA.first()).toBeVisible({ timeout: 15_000 });
    await page.getByRole("checkbox", { name: `Select ${BULK_FAMILY_A}` }).check();
    await page.getByRole("checkbox", { name: `Select ${BULK_FAMILY_B}` }).check();
    await page.getByRole("button", { name: "Assign delivery person (2)" }).click();
    await page.getByLabel("Delivery person").selectOption("0");
    await page.getByRole("dialog").getByRole("button", { name: "Unassign", exact: true }).click();

    /* Both families sit on that driver, so clearing them is an overwrite — it confirms */
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("2 of 2 selected families are assigned and will be unassigned.");
    await confirm.getByRole("button", { name: "Yes, unassign" }).click();

    await expect(page.getByText("Delivery person cleared for 2 families")).toBeVisible({ timeout: 10_000 });

    await page.goto("/admin/delivery-slips");
    await page.getByLabel("Scope").selectOption("specific");
    await page.getByLabel("Delivery person").selectOption(String(deliveryUserId));
    await expect(page.locator(".delivery-slip-card").filter({ hasText: BULK_FAMILY_A })).toHaveCount(0, {
      timeout: 10_000,
    });

    await context.close();
  });
});

// ── Delivery method (admin-set, free text) ─────────────────────────────────

let deliveryMethodFamilyId: number | undefined;

test.describe.serial("Admin Family Lifecycle — delivery method", () => {
  test.afterAll(async ({ request }) => {
    if (deliveryMethodFamilyId) {
      const authed = await loginViaApi(request);
      await deleteFamilyViaApi(authed, deliveryMethodFamilyId);
      await authed.dispose();
    }
  });

  test("admin sets a custom delivery method on a family and it reaches the slip", async ({ browser }) => {
    const suffix = Math.random().toString(36).slice(2, 8);
    const familyName = `E2E Method Family ${suffix}`;
    // Deliberately not one of the suggested values — the field is free text.
    const method = `Curbside ${suffix}`;

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    /* Create the family with a delivery method typed into the form */
    await page.goto("/admin/families");
    await page.getByRole("button", { name: "+ Add family" }).click();
    await expect(page.getByLabel("Referrer")).toBeVisible({ timeout: 10_000 });
    await page.getByLabel("Referrer").selectOption({ index: 1 });
    await page.getByLabel("Family Name", { exact: true }).fill(familyName);
    await page.getByLabel("Contact Name", { exact: true }).fill("Method Contact");
    await page.getByLabel("Family Wish", { exact: true }).fill("Method wish");
    await page.getByLabel("Address", { exact: true }).fill("none");
    await page.getByLabel("Phone Number", { exact: true }).fill("5551234567");
    await page.getByLabel("Delivery Method", { exact: true }).fill(method);
    await page.getByRole("button", { name: "Create" }).click();

    /* Reveal the hidden Delivery Method column and check the cell */
    const row = await findRowInTable(page, familyName);
    expect(row).not.toBeNull();
    const rawId = await (row as Locator).getAttribute("data-id");
    if (rawId) deliveryMethodFamilyId = parseInt(rawId, 10);

    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Delivery Method", { exact: true }).check();
    await page.getByRole("button", { name: "Apply", exact: true }).click();
    await expect(page.getByRole("columnheader", { name: "Delivery Method" })).toBeVisible({ timeout: 10_000 });
    await expect(row as Locator).toContainText(method, { timeout: 10_000 });

    /* Edit it to a suggested value — the form pre-fills the current one */
    await (row as Locator).getByRole("button", { name: "Edit" }).click();
    const methodInput = page.getByLabel("Delivery Method", { exact: true });
    await expect(methodInput).toHaveValue(method, { timeout: 10_000 });
    await methodInput.fill("Delivery");
    await page.getByRole("button", { name: "Update" }).click();
    await expect(row as Locator).toContainText("Delivery", { timeout: 10_000 });

    /* The driver sees it on the printed slip */
    await page.goto("/admin/delivery-slips");
    const card = page.locator(".delivery-slip-card").filter({ hasText: familyName });
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(card).toContainText("Method: Delivery");

    await context.close();
  });
});
