/** Family thank-you photos — the family uploads, the admin forwards to the donor. */
import { test, expect, request as playwrightRequest, type Browser, type BrowserContext, type Page } from "@playwright/test";
import {
  createDonorWithUser,
  createFamilyUserViaApi,
  createFamilyViaApi,
  createReferrerWithUser,
  deleteClaimViaApi,
  deleteFamilyViaApi,
  deleteReferrerViaApi,
  deleteUserViaApi,
  fullyApproveFamilyViaApi,
  loginViaApi,
} from "../helpers/api";
import { getBaseUrl } from "../helpers/env";

const SUFFIX = Math.random().toString(36).slice(2, 8);
const PASSWORD = "Password123!";
const FAMILY_NAME = `E2E ThankYou Photo Family ${SUFFIX}`;
const DONOR_EMAIL = `e2e-thankyou-photo-donor-${SUFFIX}@example.com`;
const FAMILY_EMAIL = `e2e-thankyou-photo-family-${SUFFIX}@example.com`;
const NOTE = `The kids loved the coats (${SUFFIX})!`;

/**
 * A 1x1 PNG that actually decodes — the family upload path re-encodes what it
 * stores (metadata stripping), so a sniff-only stub would be refused.
 */
const PNG_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64");

const data: {
  referrerId?: number;
  referrerUserId?: number;
  familyId?: number;
  familyUserId?: number;
  donorUserId?: number;
  claimId?: number;
} = {};

test.describe.serial("Family thank-you photos", () => {
  test.beforeAll(async ({ request: req }) => {
    const admin = await loginViaApi(req);
    try {
      const referrer = await createReferrerWithUser(admin, {
        name: `E2E ThankYou Photo Ref ${SUFFIX}`,
        familyLimit: 2,
        phoneNumber: "555-000-8888",
        email: `e2e-thankyou-photo-ref-${SUFFIX}@example.com`,
        password: PASSWORD,
      });
      data.referrerId = referrer.referrerId;
      data.referrerUserId = referrer.userId;

      const family = await createFamilyViaApi(admin, referrer.referrerId, {
        familyName: FAMILY_NAME,
        familyWish: `E2E thank-you photo wish ${SUFFIX}`,
        contactName: `Thank You Photo Contact ${SUFFIX}`,
        phoneNumber: "555-222-4444",
        address: `8 Thank You Photo Lane ${SUFFIX}`,
      });
      data.familyId = family.familyId;
      await fullyApproveFamilyViaApi(admin, family.familyId);

      const familyUser = await createFamilyUserViaApi(admin, {
        email: FAMILY_EMAIL,
        password: PASSWORD,
        familyId: family.familyId,
        displayName: `Thank You Photo Family User ${SUFFIX}`,
      });
      data.familyUserId = familyUser.userId;

      const donor = await createDonorWithUser(admin, {
        email: DONOR_EMAIL,
        password: PASSWORD,
        displayName: `Photo Sponsor ${SUFFIX}`,
      });
      data.donorUserId = donor.userId;

      // The donor gift-claims the family, then the admin fulfils it — the
      // fulfillment is what puts the family's photos on the donor's row.
      const donorCtx = await playwrightRequest.newContext({ baseURL: getBaseUrl() });
      try {
        await donorCtx.post("/api/auth/login", { data: { email: DONOR_EMAIL, password: PASSWORD } });
        const claimResp = await donorCtx.post(`/api/families/${family.familyId}/claim`, {
          data: { commitment_type: "gifts" },
        });
        if (!claimResp.ok()) throw new Error(`gift claim failed (${claimResp.status()}): ${await claimResp.text()}`);
        data.claimId = ((await claimResp.json()) as { id: number }).id;
      } finally {
        await donorCtx.dispose();
      }
      const fulfillResp = await admin.post(`/api/donor/claims/${data.claimId}/fulfill`);
      if (!fulfillResp.ok()) throw new Error(`fulfill failed (${fulfillResp.status()}): ${await fulfillResp.text()}`);
    } finally {
      await admin.dispose();
    }
  });

  test.afterAll(async ({ request: req }) => {
    const admin = await loginViaApi(req);
    try {
      // The photos the family UI uploaded are admin-library rows too: take
      // them down through the library delete, then the rest of the scenario.
      const listResp = await admin.get("/api/admin/email-images");
      if (listResp.ok()) {
        const images = ((await listResp.json()) as { images: { id: number; family_name: string | null }[] }).images;
        for (const image of images.filter((i) => i.family_name === FAMILY_NAME)) {
          await admin.delete(`/api/admin/email-images/${image.id}`);
        }
      } else {
        console.warn(`[family-thank-you-photos] library list returned ${listResp.status()} — uploaded photos left behind`);
      }
      const unmark = await admin.post("/api/admin/thank-you/unthanked", { data: { email: DONOR_EMAIL } });
      if (!unmark.ok()) console.warn(`[family-thank-you-photos] unmark returned ${unmark.status()}`);
      if (data.claimId) await deleteClaimViaApi(admin, data.claimId);
      // Family user before the family: deleting the family cascade-disables
      // its user accounts, which would make this a 404 no-op.
      if (data.familyUserId) await deleteUserViaApi(admin, data.familyUserId);
      if (data.familyId) await deleteFamilyViaApi(admin, data.familyId);
      if (data.donorUserId) await deleteUserViaApi(admin, data.donorUserId);
      if (data.referrerUserId) await deleteUserViaApi(admin, data.referrerUserId);
      if (data.referrerId) await deleteReferrerViaApi(admin, data.referrerId);
    } finally {
      await admin.dispose();
    }
  });

  async function familyPage(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email").fill(FAMILY_EMAIL);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(/\/dashboard/);
    await page.goto("/family/dashboard");
    return { context, page };
  }

  test("the family uploads photos with a note and can remove one", async ({ browser }) => {
    const { context, page } = await familyPage(browser);
    try {
      // The note is one value per family, saved independently of the photos.
      await page.getByLabel(/Thank-you note/).fill(NOTE);
      await page.getByRole("button", { name: "Save note" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Thank-you note saved" })).toBeVisible({ timeout: 10_000 });
      await page.getByLabel(/parent\/guardian/).check();
      await page.setInputFiles('input[type="file"]', [
        { name: `card-a-${SUFFIX}.png`, mimeType: "image/png", buffer: PNG_BYTES },
        { name: `card-b-${SUFFIX}.png`, mimeType: "image/png", buffer: PNG_BYTES },
      ]);
      const thumbs = page.locator('img[src*="/api/email-images/"]');
      await expect(thumbs).toHaveCount(2, { timeout: 15_000 });
      await expect(page.getByLabel(/Thank-you note/)).toHaveValue(NOTE);

      await page.getByRole("button", { name: "Remove" }).first().click();
      await page.getByRole("button", { name: "Yes, remove" }).click();
      await expect(thumbs).toHaveCount(1, { timeout: 10_000 });
    } finally {
      await context.close();
    }
  });

  test("the donor row shows the photo and the draft carries it to the donor", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();
    try {
      await page.goto("/admin/thank-you");
      const row = page.locator("tr").filter({ hasText: DONOR_EMAIL });
      await expect(row).toContainText(FAMILY_NAME, { timeout: 10_000 });
      await expect(row).toContainText("1 thank-you photo");

      await row.getByRole("button", { name: "Draft email" }).click();
      const dialog = page.getByRole("dialog", { name: "Send email" });
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      const message = dialog.getByLabel("Message");
      // The family's own words and the picture ride in the draft; the family
      // name never reaches the donor.
      const value = await message.inputValue();
      expect(value).toContain(NOTE);
      expect(value).toMatch(/\{\{image:[A-Za-z0-9_-]+\}\}/);
      expect(value).not.toContain(FAMILY_NAME);

      await dialog.getByRole("button", { name: "Send" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Email sent" })).toBeVisible({ timeout: 15_000 });
      await expect(row).toContainText("Thanked", { timeout: 10_000 });
    } finally {
      await context.close();
    }
  });

  test("the library shows the family upload chipped with the family name", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();
    try {
      await page.goto("/admin/emails?tab=images");
      await expect(page.getByText(`Family: ${FAMILY_NAME}`).first()).toBeVisible({ timeout: 10_000 });
    } finally {
      await context.close();
    }
  });
});
