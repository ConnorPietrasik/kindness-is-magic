/** Admin Sponsorships — the audit view for cancellations (invisible to every other surface) + restore. */
import { test, expect, request as playwrightRequest } from "@playwright/test";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import {
  createDonorWithUser,
  createIsolatedFamilyScenario,
  createReferrerWithUserAndCredentials,
  createFamilyViaApi,
  createPersonViaApi,
  approveWishChain,
  loginViaApi,
  deleteClaimViaApi,
  deleteFamilyViaApi,
  deleteReferrerViaApi,
  deleteUserViaApi,
} from "../helpers/api";
import { getAdminEmail } from "../helpers/env";

const STORAGE_ADMIN = "storage/admin.json";
const SUFFIX = Math.random().toString(36).slice(2, 8);

// Persistent paid-claim fixture (see ensurePaidFixture) — fixed identifiers
// so the claim is findable on every run. v2: the original fixture's claim was
// referrer-owned (cash claims used to be creatable by referrers); paid claims
// can't be cancelled or re-homed, so the identity moves instead of migrating
// — the old rows linger as harmless orphans in the admin lists.
const FIXTURE_TAG = "paid-sponsorship-v2";
const FIXTURE_REFERRER_NAME = `E2E Ref ${FIXTURE_TAG}`;
const FIXTURE_REFERRER_EMAIL = `e2e-ref-${FIXTURE_TAG}@example.com`;
const FIXTURE_REFERRER_PASSWORD = "Password123!";
const FIXTURE_FAMILY_NAME = `E2E Family ${FIXTURE_TAG}`;

const testData: {
  donorUserId?: number;
  donorEmail?: string;
  donorPassword?: string;
  // The scenario referrers' linked users are NOT tracked: deleting a referrer
  // cascade soft-deletes its user account(s), so a per-user cleanup delete
  // would only 404.
  // scenario 1: admin's UNPAID cash claim (canceled + restored by the admin)
  cashReferrerId?: number;
  cashFamilyId?: number;
  cashClaimId?: number;
  // scenario 2: the donor's GIFT claim (canceled by the donor)
  giftReferrerId?: number;
  giftFamilyId?: number;
  giftClaimId?: number;
  // Set when the donor-cancel test has soft-deleted the claim itself —
  // afterAll then skips its cleanup delete (re-cancelling 404s).
  giftClaimCancelled?: boolean;
  // scenario 5: a donor's gift claim the admin fulfills from the list
  fulfillReferrerId?: number;
  fulfillFamilyId?: number;
  fulfillClaimId?: number;
  fulfillDonorUserId?: number;
  // scenario 6: the admin's OWN gift claim (fulfilled from the claim page)
  ownReferrerId?: number;
  ownFamilyId?: number;
  ownClaimId?: number;
  // scenario 7: a gift claim the admin reassigns from donor A to donor B
  reassignReferrerId?: number;
  reassignFamilyId?: number;
  reassignClaimId?: number;
  reassignDonorAUserId?: number;
  reassignDonorBUserId?: number;
  reassignDonorBName?: string;
  // Kept out of the `E2E Family ${SUFFIX}` prefix the lifecycle tests count.
  reassignFamilyName?: string;
  // scenario 3: the PAID cash claim (cancel must not be offered) — PERSISTENT
  // fixture (not cleaned up in afterAll; its ids are not tracked)
  paidFamilyId?: number;
  paidClaimId?: number;
} = {};

/** Log a user in through the UI (no storageState exists for dynamic users). */
async function loginUser(browser: Browser, email: string, password: string): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/dashboard/);
  return { context, page };
}

/** One isolated, fully-approved family scenario (setup only). */
async function seedFamily(api: Parameters<typeof createIsolatedFamilyScenario>[0], tag: string) {
  const scenario = await createIsolatedFamilyScenario(api, tag);
  await approveWishChain(api, scenario.familyId, scenario.referrerEmail, scenario.referrerPassword);
  return scenario;
}

/**
 * Persistent fixture: a PAID cash claim with fixed identifiers, created once
 * and reused on every run — paid sponsorships can't be cancelled, so a
 * per-run claim would leak an orphan row each run. Also repairs crashed or
 * swept fixtures in place (unpaid claim → restore + mark-paid; half-built
 * family/referrer → reuse or rebuild; soft-deleted fixture family → restore).
 */
async function ensurePaidFixture(api: Parameters<typeof createIsolatedFamilyScenario>[0]): Promise<{ claimId: number; familyId: number }> {
  // 1. Existing fixture claim (found by the fixture family's name)
  const claimsResp = await api.get("/api/admin/claims", { params: { search: FIXTURE_FAMILY_NAME, page_size: 200 } });
  if (claimsResp.ok()) {
    const claims = ((await claimsResp.json()).claims ?? []) as Array<{
      id: number;
      commitment_type: string;
      paid_at: string | null;
      deleted_at: string | null;
      family: { id: number; deleted: boolean };
    }>;
    const cash = claims.find((c) => c.commitment_type === "cash" && c.paid_at != null) ?? claims.find((c) => c.commitment_type === "cash");
    if (cash) {
      if (cash.deleted_at != null) {
        const restored = await api.post(`/api/donor/claims/${cash.id}/restore`);
        if (!restored.ok()) throw new Error(`fixture restore failed (${restored.status()})`);
      }
      if (cash.paid_at == null) {
        const marked = await api.post(`/api/donor/claims/${cash.id}/mark-paid`, { data: {} });
        if (!marked.ok()) throw new Error(`fixture mark-paid failed (${marked.status()})`);
      }
      // The family may have been soft-deleted by an earlier run's
      // deleted-family test (the paid claim outlives it) — restore it so
      // every run starts from a paid claim under an ACTIVE family, which is
      // what the claim-detail menu assertions assume.
      if (cash.family.deleted) {
        const famRestored = await api.post(`/api/admin/families/${cash.family.id}/restore`);
        if (!famRestored.ok()) throw new Error(`fixture family restore failed (${famRestored.status()})`);
      }
      return { claimId: cash.id, familyId: cash.family.id };
    }
  }

  // 2. No claim (first run, or crashed run) — rebuild the missing pieces,
  // reusing a crashed run's fully-approved family when one survives.
  let familyId: number | null = null;
  const famsResp = await api.get("/api/admin/families", { params: { search_name: FIXTURE_FAMILY_NAME, page_size: 50 } });
  if (famsResp.ok()) {
    const fams = ((await famsResp.json()).families ?? []) as Array<{ id: number; wish_approval_status: string }>;
    familyId = fams.find((f) => f.wish_approval_status === "fully_approved")?.id ?? null;
  }
  if (familyId == null) {
    let referrerId: number | null = null;
    const refsResp = await api.get("/api/admin/referrers", { params: { search: FIXTURE_REFERRER_NAME, page_size: 50 } });
    if (refsResp.ok()) {
      const refs = ((await refsResp.json()).referrers ?? []) as Array<{ id: number; name: string }>;
      referrerId = refs.find((r) => r.name === FIXTURE_REFERRER_NAME)?.id ?? null;
    }
    if (referrerId == null) {
      const referrer = await createReferrerWithUserAndCredentials(api, {
        name: FIXTURE_REFERRER_NAME,
        familyLimit: 5,
        phoneNumber: "555-000-9999",
        email: FIXTURE_REFERRER_EMAIL,
        password: FIXTURE_REFERRER_PASSWORD,
      });
      referrerId = referrer.referrerId;
    }
    const family = await createFamilyViaApi(api, referrerId, {
      familyName: FIXTURE_FAMILY_NAME,
      familyWish: "A warm blanket for everyone",
      contactName: `Contact ${FIXTURE_TAG}`,
      phoneNumber: "555-111-2222",
      address: "none",
    });
    await createPersonViaApi(api, family.familyId, {
      givenName: `Child ${FIXTURE_TAG}`,
      role: "son",
      age: 7,
      wish: "Warm winter coat",
      size: "7",
      funWish: "LEGO set",
    });
    await approveWishChain(api, family.familyId, FIXTURE_REFERRER_EMAIL, FIXTURE_REFERRER_PASSWORD);
    familyId = family.familyId;
  }

  // 3. Only admins may create cash claims, so the fixture claim's donor is
  // the admin account — create it and mark it paid, both as admin.
  const claim = await api.post(`/api/families/${familyId}/claim`, { data: { commitment_type: "cash" } });
  if (!claim.ok()) throw new Error(`fixture claim failed (${claim.status()})`);
  const claimId = (await claim.json()).id;
  const marked = await api.post(`/api/donor/claims/${claimId}/mark-paid`, { data: {} });
  if (!marked.ok()) throw new Error(`fixture mark-paid failed (${marked.status()})`);
  return { claimId, familyId };
}

test.describe.serial("Admin — Sponsorships", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    // Hygiene: restore stale admin-owned, unpaid, soft-deleted CASH claims left
    // by a crashed run (they would collide with test 2's assertion). Claims
    // whose family was also deleted are skipped (restore 404s) — test 2
    // narrows by family name for that reason.
    const stale = await api.get("/api/admin/claims", { params: { status: "cancelled", page_size: 200 } });
    if (stale.ok()) {
      for (const item of (
        (await stale.json()).claims as Array<{
          id: number;
          donor_email: string;
          commitment_type: string;
          paid_at: string | null;
          family: { deleted: boolean };
        }>
      )) {
        if (
          item.donor_email === getAdminEmail() &&
          item.commitment_type === "cash" &&
          item.paid_at == null &&
          !item.family.deleted
        ) {
          const resp = await api.post(`/api/donor/claims/${item.id}/restore`);
          if (!resp.ok()) console.log(`stale restore of claim ${item.id}: ${resp.status()}`);
        }
      }
    }

    // Hygiene: cancel any UNFULFILLED admin-owned gift claims left active by
    // an earlier crashed run (or made by hand on this shared dev stack).
    // Scenario 6 seeds one below, and the gift cap (GIFT_CLAIM_CAP = 5) counts
    // the admin's unfulfilled gift claims — at the cap the seed 400s and the
    // whole file fails. No other spec creates admin gift claims (they all use
    // donor accounts), so pruning these can't collide with a parallel worker.
    const adminGifts = await api.get("/api/admin/claims", { params: { status: "active", page_size: 200 } });
    if (adminGifts.ok()) {
      for (const item of (
        (await adminGifts.json()).claims as Array<{ id: number; donor_email: string; commitment_type: string; fulfilled_at: string | null }>
      )) {
        if (item.donor_email === getAdminEmail() && item.commitment_type === "gifts" && item.fulfilled_at == null) {
          await deleteClaimViaApi(api, item.id);
        }
      }
    }

    // Donor (scenario 2 owner)
    const donor = await createDonorWithUser(api, {
      email: `e2e-donor-${SUFFIX}@example.com`,
      password: "Password123!",
      displayName: `Cancelled Donor ${SUFFIX}`,
    });
    testData.donorUserId = donor.userId;
    testData.donorEmail = donor.email;
    testData.donorPassword = donor.password;

    // Scenario 1: admin's unpaid cash claim (recovery path)
    const cash = await seedFamily(api, SUFFIX);
    testData.cashReferrerId = cash.referrerId;
    testData.cashFamilyId = cash.familyId;
    const cashClaim = await api.post(`/api/families/${cash.familyId}/claim`, { data: { commitment_type: "cash" } });
    if (!cashClaim.ok()) throw new Error(`cash claim seed failed (${cashClaim.status()})`);
    testData.cashClaimId = (await cashClaim.json()).id;

    // Scenario 2: the donor's gift claim
    const gift = await seedFamily(api, `${SUFFIX}-gift`);
    testData.giftReferrerId = gift.referrerId;
    testData.giftFamilyId = gift.familyId;
    const donorApi = await playwrightRequest.newContext();
    await donorApi.post("/api/auth/login", { data: { email: donor.email, password: donor.password } });
    const giftClaim = await donorApi.post(`/api/families/${gift.familyId}/claim`, { data: { commitment_type: "gifts" } });
    if (!giftClaim.ok()) throw new Error(`gift claim seed failed (${giftClaim.status()})`);
    testData.giftClaimId = (await giftClaim.json()).id;
    await donorApi.dispose();

    // Scenario 5: the gift claim the admin fulfills from the list. Its own
    // donor, not the admin's: the gift cap counts a user's unfulfilled gift
    // claims, so borrowing the admin account would make the seed depend on
    // whatever gift claims earlier runs left behind.
    const fulfill = await seedFamily(api, `${SUFFIX}-fulfill`);
    testData.fulfillReferrerId = fulfill.referrerId;
    testData.fulfillFamilyId = fulfill.familyId;
    const fulfillDonor = await createDonorWithUser(api, {
      email: `e2e-donor-fulfill-${SUFFIX}@example.com`,
      password: "Password123!",
      displayName: `Fulfill Donor ${SUFFIX}`,
    });
    testData.fulfillDonorUserId = fulfillDonor.userId;
    const fulfillDonorApi = await playwrightRequest.newContext();
    await fulfillDonorApi.post("/api/auth/login", { data: { email: fulfillDonor.email, password: fulfillDonor.password } });
    const fulfillClaim = await fulfillDonorApi.post(`/api/families/${fulfill.familyId}/claim`, { data: { commitment_type: "gifts" } });
    if (!fulfillClaim.ok()) throw new Error(`fulfill claim seed failed (${fulfillClaim.status()})`);
    testData.fulfillClaimId = (await fulfillClaim.json()).id;
    await fulfillDonorApi.dispose();

    // Scenario 6: the admin's own gift claim. The test needs an admin-owned
    // one, and the admin account is the only identity with a context here —
    // safe to borrow because the gift-cap prune above clears the admin's
    // unfulfilled gift claims first.
    const own = await seedFamily(api, `${SUFFIX}-own`);
    testData.ownReferrerId = own.referrerId;
    testData.ownFamilyId = own.familyId;
    const ownClaim = await api.post(`/api/families/${own.familyId}/claim`, { data: { commitment_type: "gifts" } });
    if (!ownClaim.ok()) throw new Error(`own claim seed failed (${ownClaim.status()})`);
    testData.ownClaimId = (await ownClaim.json()).id;

    // Scenario 7: donor A's gift claim, reassigned to donor B by the admin.
    // A distinct suffix: the lifecycle tests count rows by the `E2E Family
    // ${SUFFIX}` prefix, and this claim stays active the whole run.
    const reassign = await seedFamily(api, `reassign-${Math.random().toString(36).slice(2, 8)}`);
    testData.reassignReferrerId = reassign.referrerId;
    testData.reassignFamilyId = reassign.familyId;
    testData.reassignFamilyName = reassign.familyName;
    const reassignDonorA = await createDonorWithUser(api, {
      email: `e2e-donor-reassign-a-${SUFFIX}@example.com`,
      password: "Password123!",
      displayName: `Reassign Donor A ${SUFFIX}`,
    });
    testData.reassignDonorAUserId = reassignDonorA.userId;
    const reassignDonorB = await createDonorWithUser(api, {
      email: `e2e-donor-reassign-b-${SUFFIX}@example.com`,
      password: "Password123!",
      displayName: `Reassign Donor B ${SUFFIX}`,
    });
    testData.reassignDonorBUserId = reassignDonorB.userId;
    testData.reassignDonorBName = `Reassign Donor B ${SUFFIX}`;
    const reassignDonorApi = await playwrightRequest.newContext();
    await reassignDonorApi.post("/api/auth/login", { data: { email: reassignDonorA.email, password: reassignDonorA.password } });
    const reassignClaim = await reassignDonorApi.post(`/api/families/${reassign.familyId}/claim`, { data: { commitment_type: "gifts" } });
    if (!reassignClaim.ok()) throw new Error(`reassign claim seed failed (${reassignClaim.status()})`);
    testData.reassignClaimId = (await reassignClaim.json()).id;
    await reassignDonorApi.dispose();

    // Scenario 3: the PAID cash claim — persistent fixture (see
    // ensurePaidFixture): created once, reused on every run, never cleaned up.
    const paid = await ensurePaidFixture(api);
    testData.paidFamilyId = paid.familyId;
    testData.paidClaimId = paid.claimId;

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    // Clean up the per-run scenarios. The paid fixture is deliberately NOT
    // touched: paid claims cannot be cancelled, so deleting its family would
    // just orphan the claim (and re-creating it per run is what the fixture
    // design avoids).
    if (testData.cashClaimId) await deleteClaimViaApi(authed, testData.cashClaimId);
    // The donor-cancel test soft-deletes this claim itself — a second cancel
    // would 404 (deleted claims aren't findable), so only clean up when the
    // test didn't run to completion.
    if (testData.giftClaimId && !testData.giftClaimCancelled) await deleteClaimViaApi(authed, testData.giftClaimId);
    if (testData.fulfillClaimId) await deleteClaimViaApi(authed, testData.fulfillClaimId);
    // A fulfilled gift claim was never paid, so the cancel path still takes it.
    if (testData.ownClaimId) await deleteClaimViaApi(authed, testData.ownClaimId);
    if (testData.cashFamilyId) await deleteFamilyViaApi(authed, testData.cashFamilyId);
    if (testData.giftFamilyId) await deleteFamilyViaApi(authed, testData.giftFamilyId);
    if (testData.fulfillFamilyId) await deleteFamilyViaApi(authed, testData.fulfillFamilyId);
    if (testData.ownFamilyId) await deleteFamilyViaApi(authed, testData.ownFamilyId);
    if (testData.cashReferrerId) await deleteReferrerViaApi(authed, testData.cashReferrerId);
    if (testData.giftReferrerId) await deleteReferrerViaApi(authed, testData.giftReferrerId);
    if (testData.fulfillReferrerId) await deleteReferrerViaApi(authed, testData.fulfillReferrerId);
    if (testData.ownReferrerId) await deleteReferrerViaApi(authed, testData.ownReferrerId);
    // (The scenario referrers' users were cascade-disabled by
    // deleteReferrerViaApi above — nothing left to delete there.)
    if (testData.reassignClaimId) await deleteClaimViaApi(authed, testData.reassignClaimId);
    if (testData.reassignFamilyId) await deleteFamilyViaApi(authed, testData.reassignFamilyId);
    if (testData.reassignReferrerId) await deleteReferrerViaApi(authed, testData.reassignReferrerId);
    if (testData.reassignDonorAUserId) await deleteUserViaApi(authed, testData.reassignDonorAUserId);
    if (testData.reassignDonorBUserId) await deleteUserViaApi(authed, testData.reassignDonorBUserId);
    if (testData.donorUserId) await deleteUserViaApi(authed, testData.donorUserId);
    if (testData.fulfillDonorUserId) await deleteUserViaApi(authed, testData.fulfillDonorUserId);
    await authed.dispose();
  });

  test("admin cancels an unpaid cash sponsorship from the claim detail", async ({ browser }) => {
    if (!testData.cashClaimId) {
      test.skip();
      return;
    }

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto(`/donor/claims/${testData.cashClaimId}`);
      await expect(page.getByText("Awaiting payment")).toBeVisible();

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Cancel sponsorship" }).click();
      await page.getByRole("button", { name: "Yes, cancel" }).click();
      await expect(page.getByText("Sponsorship cancelled")).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("admin sees the cancelled sponsorship and can restore it", async ({ browser }) => {
    if (!testData.cashClaimId) {
      test.skip();
      return;
    }

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto("/admin/sponsorships");
      // Narrow to this run's cancelled claim: the Cancelled filter is shared
      // across runs, and crashed runs can leave admin-owned claims whose
      // families were deleted in afterAll — unrestorable (see the hygiene
      // loop in beforeAll), so they linger in the list as audit rows.
      await page.getByLabel("Sponsorship status filter").selectOption("cancelled");
      await page.getByLabel("Donor name, email or family name").fill(`E2E Family ${SUFFIX}`);

      // The cancelled claim is visible — the search above narrowed the list
      // to this run's family name. The search input debounces 1s before
      // refetching, and toBeVisible strict-mode-fails on the pre-search
      // render — wait for the narrowing.
      const row = page.getByRole("row").filter({ hasText: `E2E Family ${SUFFIX}` });
      await expect(row).toHaveCount(1);
      await expect(row).toBeVisible();
      await expect(row).toContainText("cash");
      // The family name is shown (searchable by name, visible on the row)
      await expect(row).toContainText(`E2E Family ${SUFFIX}`);

      // Restore it
      await row.getByRole("button", { name: "Restore" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(`E2E Family ${SUFFIX}`);
      await dialog.getByRole("button", { name: "Restore" }).click();

      // Success toast + the row disappears from the list
      await expect(page.getByRole("alert")).toContainText("restored");
      await expect(page.getByRole("row").filter({ hasText: `E2E Family ${SUFFIX}` })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("admin fulfills a gift sponsorship straight from the list", async ({ browser }) => {
    if (!testData.fulfillClaimId) {
      test.skip();
      return;
    }

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto("/admin/sponsorships");
      await page.getByLabel("Donor name, email or family name").fill(`E2E Family ${SUFFIX}-fulfill`);

      // The search debounces 1s before refetching — toHaveCount waits it out
      const row = page.getByRole("row").filter({ hasText: `E2E Family ${SUFFIX}-fulfill` });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText("Active");

      await row.getByRole("button", { name: "Mark fulfilled" }).click();

      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText(`E2E Family ${SUFFIX}-fulfill`);
      // A gift fulfillment also closes the family's wishes out
      await expect(dialog).toContainText("wishes will also be marked as received");
      await dialog.getByRole("button", { name: "Yes, fulfill" }).click();

      await expect(page.getByRole("alert")).toContainText("marked as fulfilled");
      // The row closes out in place: Fulfilled, and nothing left to fulfill
      await expect(row).toContainText("Fulfilled");
      await expect(row.getByRole("button", { name: "Mark fulfilled" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("admin fulfills their own sponsorship from the claim page", async ({ browser }) => {
    if (!testData.ownClaimId) {
      test.skip();
      return;
    }

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto(`/donor/claims/${testData.ownClaimId}`);
      await expect(page.getByText("Family Members & Wishes")).toBeVisible({ timeout: 10_000 });

      // The donor is named even though it is the admin.
      await expect(page.getByText("Donor", { exact: true })).toBeVisible();

      await page.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Mark fulfilled" }).click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText("wishes will also be marked as received");
      await dialog.getByRole("button", { name: "Yes, fulfill" }).click();

      await expect(page.getByRole("alert")).toContainText("marked as fulfilled");
      // Closed out — the action is gone from the menu
      await page.getByRole("button", { name: "More actions" }).click();
      await expect(page.getByRole("menuitem", { name: "Mark fulfilled" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("donor cancels a gift sponsorship; admin sees it with a disabled restore", async ({ browser }) => {
    if (!testData.donorEmail || !testData.donorPassword || !testData.giftClaimId) {
      test.skip();
      return;
    }

    // Donor cancels from the claim list
    const donor = await loginUser(browser, testData.donorEmail, testData.donorPassword!);
    try {
      await donor.page.goto("/donor/claims");
      await donor.page.getByRole("link", { name: "View" }).first().click();
      await expect(donor.page).toHaveURL(/\/donor\/claims\/\d+/);

      await donor.page.getByRole("button", { name: "More actions" }).click();
      await donor.page.getByRole("menuitem", { name: "Cancel sponsorship" }).click();
      await donor.page.getByRole("button", { name: "Yes, cancel" }).click();
      await expect(donor.page.getByText("Sponsorship cancelled")).toBeVisible();
      // The claim is already soft-deleted — tell afterAll not to cancel again.
      testData.giftClaimCancelled = true;
    } finally {
      await donor.context.close();
    }

    // Admin sees the cancellation under the Cancelled filter — gifts cannot be restored
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto("/admin/sponsorships");
      await page.getByLabel("Sponsorship status filter").selectOption("cancelled");

      // Anchor on the donor's display name (unique per run) — the Email
      // column is hidden by default, so the row text has no email.
      const row = page.getByRole("row").filter({ hasText: `Cancelled Donor ${SUFFIX}` });
      await expect(row).toBeVisible();
      await expect(row).toContainText("gifts");
      await expect(row).toContainText(`E2E Family ${SUFFIX}-gift`);

      const restore = row.getByRole("button", { name: "Restore" });
      await expect(restore).toBeDisabled();
      await expect(restore).toHaveAttribute("title", "Gift sponsorships cannot be restored");
    } finally {
      await context.close();
    }
  });

  test("paid cash claim: cancel is not offered", async ({ browser }) => {
    if (!testData.paidClaimId) {
      test.skip();
      return;
    }

    // The fixture claim's donor is the admin account (only admins create
    // cash claims) — as its owner Edit details is offered, but cancel is not
    // offered on a paid claim.
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto(`/donor/claims/${testData.paidClaimId}`);
      await expect(page.getByText("Paid", { exact: true })).toBeVisible();

      await page.getByRole("button", { name: "More actions" }).click();
      await expect(page.getByRole("menuitem", { name: "Edit details" })).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Cancel sponsorship" })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });

  test("view works on a sponsorship whose family was deleted", async ({ browser, request }) => {
    if (!testData.paidClaimId || !testData.paidFamilyId) {
      test.skip();
      return;
    }

    // The fixture family is active here — ensurePaidFixture restored it if
    // a previous run's pass through this test left it deleted. The 404
    // tolerance is only a safety net for the delete below.
    const authed = await loginViaApi(request);
    const resp = await authed.delete(`/api/admin/families/${testData.paidFamilyId}`);
    await authed.dispose();
    if (!resp.ok() && resp.status() !== 404) throw new Error(`family delete failed (${resp.status()})`);

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      // The sponsorships row stays identifiable by the (now deleted)
      // family's name — the name, not the positional display ID, is stable.
      await page.goto("/admin/sponsorships");
      await page.getByLabel("Donor name, email or family name").fill(FIXTURE_FAMILY_NAME);
      const row = page.getByRole("row").filter({ hasText: FIXTURE_FAMILY_NAME });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(FIXTURE_FAMILY_NAME);

      // No 404 — the claim record stays readable; the non-enumerable family
      // shows as #<pk> (display IDs are positions among active families)
      await page.goto(`/donor/claims/${testData.paidClaimId}`);
      await expect(page.getByRole("heading", { name: `Family #${testData.paidFamilyId}` })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  // The two tests below read the states the earlier ones leave behind, which is
  // why this file is serial: the run's four sponsorships end up as one restored
  // cash claim (active), the donor's cancelled gift claim, and the two fulfilled
  // gift claims (from the list and from the claim page).

  test("the status filter partitions the lifecycle states", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto("/admin/sponsorships");
      // Every family this run created shares the prefix, so one search narrows
      // the shared list down to exactly this run's four sponsorships.
      await page.getByLabel("Donor name, email or family name").fill(`E2E Family ${SUFFIX}`);
      const rows = page.getByRole("row").filter({ hasText: `E2E Family ${SUFFIX}` });
      await expect(rows).toHaveCount(4);

      const statusFilter = page.getByLabel("Sponsorship status filter");

      // Fulfilled: the two gift sponsorships the earlier tests closed out
      await statusFilter.selectOption("fulfilled");
      await expect(rows).toHaveCount(2);

      // Active no longer counts them — it means "committed and not yet done",
      // so only the restored cash claim is left.
      await statusFilter.selectOption("active");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("cash");

      // Cancelled: the donor's gift claim. 2 + 1 + 1 = 4 — the three buckets
      // partition the list with no row in two of them.
      await statusFilter.selectOption("cancelled");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText("gifts");

      await statusFilter.selectOption("");
      await expect(rows).toHaveCount(4);
    } finally {
      await context.close();
    }
  });

  test("sorting by status orders the lifecycle states", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto("/admin/sponsorships");
      await page.getByLabel("Donor name, email or family name").fill(`E2E Family ${SUFFIX}`);
      const rows = page.getByRole("row").filter({ hasText: `E2E Family ${SUFFIX}` });
      await expect(rows).toHaveCount(4);

      await page.getByRole("button", { name: "Sort by Status" }).click();
      await expect(page.getByRole("button", { name: "Sort by Status, ascending" })).toBeVisible();
      // The sort is a new query key, so the table refetches before it settles
      await expect(rows).toHaveCount(4);

      // Ascending puts the dead state last, whatever the shared list holds
      // around it — the ranks differ, so no tie can reorder these.
      const texts = await rows.allInnerTexts();
      expect(texts.findIndex((text) => text.includes("Cancelled"))).toBe(3);

      // Reversing puts it first
      await page.getByRole("button", { name: "Sort by Status, ascending" }).click();
      await expect(page.getByRole("button", { name: "Sort by Status, descending" })).toBeVisible();
      await expect(rows).toHaveCount(4);

      const reversed = await rows.allInnerTexts();
      expect(reversed.findIndex((text) => text.includes("Cancelled"))).toBe(0);
    } finally {
      await context.close();
    }
  });

  test("Family ID and Family Name columns sort and filter independently", async ({ browser, request: req }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto("/admin/sponsorships");
      await page.getByLabel("Donor name, email or family name").fill(`E2E Family ${SUFFIX}`);
      const rows = page.getByRole("row").filter({ hasText: `E2E Family ${SUFFIX}` });
      await expect(rows).toHaveCount(4);

      // Family Name sort: alphabetical, so the base name first, then the
      // -fulfill / -gift / -own variants in that order. Poll on the rendered
      // order itself — the row count and the button label settle before the
      // refetch lands, so neither proves the sorted rows are on screen.
      await page.getByRole("button", { name: "Sort by Family Name" }).click();
      await expect(page.getByRole("button", { name: "Sort by Family Name, ascending" })).toBeVisible();
      await expect
        .poll(async () => {
          const texts = await rows.allInnerTexts();
          return (
            texts.length === 4 &&
            !texts[0]!.includes(`${SUFFIX}-`) &&
            texts[1]!.includes("-fulfill") &&
            texts[2]!.includes("-gift") &&
            texts[3]!.includes("-own")
          );
        })
        .toBe(true);
      const byName = await rows.allInnerTexts();
      expect(byName[0]).not.toContain("-fulfill");
      expect(byName[1]).toContain("-fulfill");
      expect(byName[2]).toContain("-gift");
      expect(byName[3]).toContain("-own");

      // Family ID sort: the (second) ID cells run in display-ID hierarchy
      // order, whatever the shared stack's absolute positions are. Read the
      // cell per row — a chained rows.locator("td").nth(1) would only ever
      // return the first row's second cell.
      const familyIdCells = async (): Promise<string[]> =>
        Promise.all((await rows.all()).map((row) => row.locator("td").nth(1).innerText()));
      const isAscendingDisplayIds = (ids: string[]): boolean => {
        if (ids.length !== 4) return false;
        const parsed = ids.map((text) => text.trim().split("-").map(Number));
        if (parsed.some((parts) => parts.length !== 2 || parts.some((n) => !Number.isFinite(n)))) return false;
        for (let i = 1; i < parsed.length; i++) {
          const prev = parsed[i - 1]!;
          const curr = parsed[i]!;
          if (!(curr[0]! > prev[0]! || (curr[0] === prev[0] && curr[1]! > prev[1]!))) return false;
        }
        return true;
      };
      await page.getByRole("button", { name: "Sort by Family ID" }).click();
      await expect(page.getByRole("button", { name: "Sort by Family ID, ascending" })).toBeVisible();
      await expect.poll(async () => isAscendingDisplayIds(await familyIdCells())).toBe(true);
      const ids = await familyIdCells();
      const parsed = ids.map((text) => text.trim().split("-").map(Number));
      for (let i = 1; i < parsed.length; i++) {
        const prev = parsed[i - 1]!;
        const curr = parsed[i]!;
        expect(curr[0]! > prev[0]! || (curr[0] === prev[0] && curr[1]! > prev[1]!)).toBe(true);
      }

      // Family Name column filter narrows to one row.
      await page.getByLabel("Filter by Family Name").fill(`${SUFFIX}-gift`);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(`E2E Family ${SUFFIX}-gift`);

      // Family ID column filter: the gift family's display ID, fetched as
      // setup input (the assertion is the UI narrowing, not the ID itself).
      const api = await loginViaApi(req);
      const claimsResp = await api.get("/api/admin/claims", { params: { search: `E2E Family ${SUFFIX}-gift` } });
      const giftClaim = ((await claimsResp.json()).claims as Array<{ family: { display_id: string } }>)[0];
      await api.dispose();
      await page.getByLabel("Filter by Family Name").fill("");
      await expect(rows).toHaveCount(4);
      await page.getByLabel("Filter by Family ID").fill(giftClaim.family.display_id);
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(`E2E Family ${SUFFIX}-gift`);
    } finally {
      await context.close();
    }
  });

  test("admin changes a sponsorship's donor, through the warning", async ({ browser }) => {
    if (!testData.reassignClaimId || !testData.reassignDonorBName || !testData.reassignFamilyName) {
      test.skip();
      return;
    }

    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();
    try {
      await page.goto("/admin/sponsorships");
      await page.getByLabel("Donor name, email or family name").fill(testData.reassignFamilyName);
      const row = page.getByRole("row").filter({ hasText: testData.reassignFamilyName });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(`Reassign Donor A ${SUFFIX}`);

      await row.getByRole("button", { name: "Change donor" }).click();
      await expect(page.getByRole("alert")).toContainText("Warning:");
      await page.getByLabel("New donor").selectOption({ label: testData.reassignDonorBName });
      await page.getByRole("button", { name: "Continue" }).click();

      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toContainText(`from Reassign Donor A ${SUFFIX} to ${testData.reassignDonorBName}`);
      await dialog.getByRole("button", { name: "Yes, change donor" }).click();

      await expect(page.getByRole("alert")).toContainText(`moved to ${testData.reassignDonorBName}`);
      await expect(row).toContainText(testData.reassignDonorBName);
      await expect(row).not.toContainText(`Reassign Donor A ${SUFFIX}`);
    } finally {
      await context.close();
    }
  });
});
