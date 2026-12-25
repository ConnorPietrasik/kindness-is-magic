/** Admin — Family Thank-Yous. The per-family forward, and the donor-less case. */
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
  markFamilyHandedOffViaApi,
} from "../helpers/api";
import { getBaseUrl } from "../helpers/env";

const SUFFIX = Math.random().toString(36).slice(2, 8);
const PASSWORD = "Password123!";
const SPONSORED_FAMILY = `E2E FT Sponsored ${SUFFIX}`;
const DONORLESS_FAMILY = `E2E FT Donorless ${SUFFIX}`;
const SPONSOR_EMAIL = `e2e-ft-sponsor-${SUFFIX}@example.com`;
const SPONSORED_FAMILY_EMAIL = `e2e-ft-sponsored-family-${SUFFIX}@example.com`;
const DONORLESS_FAMILY_EMAIL = `e2e-ft-donorless-family-${SUFFIX}@example.com`;
const NOTE = `The kids loved the coats (${SUFFIX})!`;

/** A 1x1 PNG that actually decodes — the upload path re-encodes what it stores. */
const PNG_BYTES = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64");

const data: {
  referrerId?: number;
  referrerUserId?: number;
  sponsoredFamilyId?: number;
  sponsoredFamilyUserId?: number;
  donorUserId?: number;
  claimId?: number;
  donorlessFamilyId?: number;
  donorlessFamilyUserId?: number;
} = {};

test.describe.serial("Admin family thank-yous", () => {
  test.beforeAll(async ({ request: req }) => {
    const admin = await loginViaApi(req);
    try {
      const referrer = await createReferrerWithUser(admin, {
        name: `E2E FT Ref ${SUFFIX}`,
        familyLimit: 2,
        phoneNumber: "555-000-7777",
        email: `e2e-ft-ref-${SUFFIX}@example.com`,
        password: PASSWORD,
      });
      data.referrerId = referrer.referrerId;
      data.referrerUserId = referrer.userId;

      // The sponsored family: claimed and fulfilled by a donor, so the row
      // resolves a sponsor.
      const sponsored = await createFamilyViaApi(admin, referrer.referrerId, {
        familyName: SPONSORED_FAMILY,
        familyWish: `E2E ft wish ${SUFFIX}`,
        contactName: `FT Contact ${SUFFIX}`,
        phoneNumber: "555-333-4444",
        address: `12 FT Lane ${SUFFIX}`,
      });
      data.sponsoredFamilyId = sponsored.familyId;
      await fullyApproveFamilyViaApi(admin, sponsored.familyId);
      // Handed off so it can share below — the gate is the hand-off stamp, not the claim.
      await markFamilyHandedOffViaApi(admin, sponsored.familyId);

      const sponsoredUser = await createFamilyUserViaApi(admin, {
        email: SPONSORED_FAMILY_EMAIL,
        password: PASSWORD,
        familyId: sponsored.familyId,
        displayName: `FT Sponsored User ${SUFFIX}`,
      });
      data.sponsoredFamilyUserId = sponsoredUser.userId;

      const donor = await createDonorWithUser(admin, {
        email: SPONSOR_EMAIL,
        password: PASSWORD,
        displayName: `FT Sponsor ${SUFFIX}`,
      });
      data.donorUserId = donor.userId;

      const donorCtx = await playwrightRequest.newContext({ baseURL: getBaseUrl() });
      try {
        await donorCtx.post("/api/auth/login", { data: { email: SPONSOR_EMAIL, password: PASSWORD } });
        const claimResp = await donorCtx.post(`/api/families/${sponsored.familyId}/claim`, {
          data: { commitment_type: "gifts" },
        });
        if (!claimResp.ok()) throw new Error(`gift claim failed (${claimResp.status()}): ${await claimResp.text()}`);
        data.claimId = ((await claimResp.json()) as { id: number }).id;
      } finally {
        await donorCtx.dispose();
      }
      const fulfillResp = await admin.post(`/api/donor/claims/${data.claimId}/fulfill`);
      if (!fulfillResp.ok()) throw new Error(`fulfill failed (${fulfillResp.status()}): ${await fulfillResp.text()}`);

      // The donor-less family: claimed and fulfilled, then the claim deleted.
      const donorless = await createFamilyViaApi(admin, referrer.referrerId, {
        familyName: DONORLESS_FAMILY,
        familyWish: `E2E ft donorless wish ${SUFFIX}`,
        contactName: `FT DL Contact ${SUFFIX}`,
        phoneNumber: "555-555-6666",
        address: `14 FT Lane ${SUFFIX}`,
      });
      data.donorlessFamilyId = donorless.familyId;
      await fullyApproveFamilyViaApi(admin, donorless.familyId);

      const donorlessUser = await createFamilyUserViaApi(admin, {
        email: DONORLESS_FAMILY_EMAIL,
        password: PASSWORD,
        familyId: donorless.familyId,
        displayName: `FT Donorless User ${SUFFIX}`,
      });
      data.donorlessFamilyUserId = donorlessUser.userId;

      const donorlessCtx = await playwrightRequest.newContext({ baseURL: getBaseUrl() });
      let donorlessClaimId: number | undefined;
      try {
        await donorlessCtx.post("/api/auth/login", { data: { email: SPONSOR_EMAIL, password: PASSWORD } });
        const claimResp = await donorlessCtx.post(`/api/families/${donorless.familyId}/claim`, {
          data: { commitment_type: "gifts" },
        });
        if (!claimResp.ok()) throw new Error(`donorless claim failed (${claimResp.status()}): ${await claimResp.text()}`);
        donorlessClaimId = ((await claimResp.json()) as { id: number }).id;
      } finally {
        await donorlessCtx.dispose();
      }
      const dlFulfill = await admin.post(`/api/donor/claims/${donorlessClaimId}/fulfill`);
      if (!dlFulfill.ok()) throw new Error(`donorless fulfill failed (${dlFulfill.status()})`);
      await deleteClaimViaApi(admin, donorlessClaimId);
      // The claim is gone but the hand-off stamp remains, so the family can
      // still share below; with no active claim the row resolves no sponsor.
      await markFamilyHandedOffViaApi(admin, donorless.familyId);

      // Both families share their thank-you: a note plus one photo each.
      for (const [email, familyName] of [
        [SPONSORED_FAMILY_EMAIL, SPONSORED_FAMILY],
        [DONORLESS_FAMILY_EMAIL, DONORLESS_FAMILY],
      ] as const) {
        const familyCtx = await playwrightRequest.newContext({ baseURL: getBaseUrl() });
        try {
          await familyCtx.post("/api/auth/login", { data: { email, password: PASSWORD } });
          const noteResp = await familyCtx.patch("/api/family/thank-you-note", { data: { note: NOTE } });
          if (!noteResp.ok()) throw new Error(`note failed for ${familyName} (${noteResp.status()})`);
          const uploadResp = await familyCtx.post("/api/family/thank-you-photos", {
            data: {
              data_base64: PNG_BYTES.toString("base64"),
              donor_consent: true,
              public_consent: false,
            },
          });
          if (!uploadResp.ok()) throw new Error(`upload failed for ${familyName} (${uploadResp.status()}): ${await uploadResp.text()}`);
        } finally {
          await familyCtx.dispose();
        }
      }
    } finally {
      await admin.dispose();
    }
  });

  test.afterAll(async ({ request: req }) => {
    const admin = await loginViaApi(req);
    try {
      // The family uploads are admin-library rows too — take them down through
      // the library delete, then the rest of the scenario.
      const listResp = await admin.get("/api/admin/email-images");
      if (listResp.ok()) {
        const images = ((await listResp.json()) as { images: { id: number; family_name: string | null }[] }).images;
        for (const image of images.filter((i) => i.family_name === SPONSORED_FAMILY || i.family_name === DONORLESS_FAMILY)) {
          await admin.delete(`/api/admin/email-images/${image.id}`);
        }
      }
      if (data.claimId) await deleteClaimViaApi(admin, data.claimId);
      if (data.donorlessFamilyUserId) await deleteUserViaApi(admin, data.donorlessFamilyUserId);
      if (data.sponsoredFamilyUserId) await deleteUserViaApi(admin, data.sponsoredFamilyUserId);
      if (data.donorlessFamilyId) await deleteFamilyViaApi(admin, data.donorlessFamilyId);
      if (data.sponsoredFamilyId) await deleteFamilyViaApi(admin, data.sponsoredFamilyId);
      if (data.donorUserId) await deleteUserViaApi(admin, data.donorUserId);
      if (data.referrerUserId) await deleteUserViaApi(admin, data.referrerUserId);
      if (data.referrerId) await deleteReferrerViaApi(admin, data.referrerId);
    } finally {
      await admin.dispose();
    }
  });

  async function adminPage(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();
    return { context, page };
  }

  test("the dashboard banner counts the families owing a forward", async ({ browser }) => {
    const { context, page } = await adminPage(browser);
    try {
      await page.goto("/dashboard");
      // Sticky while anything owes a forward — both scenario families do here.
      const banner = page.getByRole("link", { name: /shared a thank-you waiting to be forwarded/ });
      await expect(banner).toBeVisible({ timeout: 10_000 });
      await expect(banner).toHaveAttribute("href", /\/admin\/thank-you\?tab=family$/);
    } finally {
      await context.close();
    }
  });

  test("lists both families — the sponsored one with its sponsor, the other without", async ({ browser }) => {
    const { context, page } = await adminPage(browser);
    try {
      await page.goto("/admin/thank-you?tab=family");
      await expect(page.getByRole("heading", { name: "Thank-You Emails" })).toBeVisible({ timeout: 10_000 });
      await expect(page.getByRole("tab", { name: "Family Thank-Yous" })).toHaveAttribute("aria-selected", "true");

      const sponsored = page.locator("tr").filter({ hasText: SPONSORED_FAMILY });
      await expect(sponsored).toContainText(SPONSOR_EMAIL, { timeout: 10_000 });
      await expect(sponsored).toContainText("1 photo");
      await expect(sponsored).toContainText("a note");
      await expect(sponsored).toContainText("Owes a forward");

      const donorless = page.locator("tr").filter({ hasText: DONORLESS_FAMILY });
      await expect(donorless).toContainText("No sponsor on file");
      await expect(donorless).toContainText("1 photo");
    } finally {
      await context.close();
    }
  });

  test("the forward opens pre-filled and a successful send marks the family forwarded", async ({ browser }) => {
    const { context, page } = await adminPage(browser);
    try {
      await page.goto("/admin/thank-you?tab=family");
      const sponsored = page.locator("tr").filter({ hasText: SPONSORED_FAMILY });
      await expect(sponsored).toContainText("Owes a forward", { timeout: 10_000 });

      await sponsored.getByRole("button", { name: "Forward", exact: true }).click();

      const dialog = page.getByRole("dialog", { name: "Send email" });
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      await expect(dialog.getByLabel("Recipient")).toHaveValue(SPONSOR_EMAIL);
      // The subject names the family by its public ID, never by name
      const subject = await dialog.getByLabel("Subject (optional)").inputValue();
      expect(subject).toMatch(/^Thank you from Family #/);
      const value = await dialog.getByLabel("Message").inputValue();
      expect(value).toContain(NOTE);
      expect(value).toMatch(/\{\{image:[A-Za-z0-9_-]+\}\}/);
      expect(value).not.toContain(SPONSORED_FAMILY);

      await dialog.getByRole("button", { name: "Send" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Email sent" })).toBeVisible({ timeout: 15_000 });

      await expect(sponsored).toContainText("Forwarded", { timeout: 10_000 });
      await expect(sponsored.getByRole("button", { name: "Mark unforwarded", exact: true })).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test("a donor-less family forwards to an address the admin types", async ({ browser }) => {
    const { context, page } = await adminPage(browser);
    try {
      await page.goto("/admin/thank-you?tab=family");
      const donorless = page.locator("tr").filter({ hasText: DONORLESS_FAMILY });
      await expect(donorless).toContainText("No sponsor on file", { timeout: 10_000 });

      await donorless.getByRole("button", { name: "Forward", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Send email" });
      await expect(dialog).toBeVisible({ timeout: 10_000 });
      // No sponsor on file — the recipient starts blank and the admin supplies one
      await expect(dialog.getByLabel("Recipient")).toHaveValue("");
      await expect(dialog).toContainText("No sponsor on file");

      await dialog.getByLabel("Recipient").fill(SPONSOR_EMAIL);
      await dialog.getByRole("button", { name: "Send" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "Email sent" })).toBeVisible({ timeout: 15_000 });
      await expect(donorless).toContainText("Forwarded", { timeout: 10_000 });
    } finally {
      await context.close();
    }
  });
});
