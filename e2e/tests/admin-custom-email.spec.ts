/**
 * Admin custom emails — an admin sends a freeform ("custom") email from a
 * family's detail page and verifies the attempt in the sent-email log.
 *
 * Self-contained: creates its own referrer, family, and family contact user
 * via API in setup (the contact user supplies the "Send email" recipient
 * prefill) and deletes all of them in afterAll. The SentEmail log row is a
 * natural by-product of the flow and stays (the log is append-only).
 */
import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import {
  createFamilyUserViaApi,
  createFamilyViaApi,
  createReferrerWithUser,
  deleteFamilyViaApi,
  deleteReferrerViaApi,
  deleteUserViaApi,
  loginViaApi,
  unsubscribeViaPublicApi,
} from "../helpers/api";
import { findRowInTable } from "../helpers/assertions";

const suffix = Math.random().toString(36).slice(2, 8);
const FAMILY_NAME = `E2E Mail Family ${suffix}`;
const FAMILY_USER_EMAIL = `e2e-mail-${suffix}@example.com`;
const CC_EMAIL = `e2e-mail-cc-${suffix}@example.com`;
const PLAIN_EMAIL = `e2e-mail-plain-${suffix}@example.com`;
// Belongs to no account and is unsubscribed — the block-gate test's Cc.
const GONE_EMAIL = `e2e-mail-gone-${suffix}@example.com`;
const SUBJECT = `E2E subject ${suffix}`;
// Distinct from SUBJECT (not a superstring of it) so the log rows for the
// same recipient stay unambiguous across tests.
const SUBJECT_CC = `E2E cc-subject ${suffix}`;
const MESSAGE = `This is an e2e custom message ${suffix}.`;

let referrerId: number | undefined;
let referrerUserId: number | undefined;
let familyId: number | undefined;
let familyUserId: number | undefined;

/**
 * Enable the Subject column via Table settings (it is hidden by default) so the
 * saved subject is visible in the table — which is also how the log rows
 * for the same recipient stay unambiguous across tests. Safe to call when
 * the column is already on — .check() on a checked box is a no-op.
 */
async function enableSubjectColumn(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Table settings" }).click();
  await page.getByLabel("Subject", { exact: true }).check();
  await page.getByRole("button", { name: "Apply" }).click();
}

test.describe.serial("Admin custom emails", () => {
  test.beforeAll(async ({ request: req }) => {
    const api = await loginViaApi(req);

    // Own referrer so the family (and its display position) is isolated from
    // every other spec's data.
    const referrer = await createReferrerWithUser(api, {
      name: `E2E Mail Ref ${suffix}`,
      familyLimit: 5,
      phoneNumber: "555-000-9999",
      email: `e2e-mail-ref-${suffix}@example.com`,
      password: "Password123!",
    });
    referrerId = referrer.referrerId;
    referrerUserId = referrer.userId;

    const family = await createFamilyViaApi(api, referrer.referrerId, {
      familyName: FAMILY_NAME,
      familyWish: "A warm blanket for everyone",
      contactName: `Contact ${suffix}`,
      phoneNumber: "555-111-2222",
      address: "123 E2E Lane",
    });
    familyId = family.familyId;

    // The family contact user is what the "Send email" recipient prefill reads.
    const user = await createFamilyUserViaApi(api, {
      email: FAMILY_USER_EMAIL,
      password: "Password123!",
      familyId,
    });
    familyUserId = user.userId;

    await api.dispose();
  });

  test.afterAll(async ({ request: req }) => {
    const authed = await loginViaApi(req);
    if (familyId) await deleteFamilyViaApi(authed, familyId);
    if (familyUserId) await deleteUserViaApi(authed, familyUserId);
    if (referrerUserId) await deleteUserViaApi(authed, referrerUserId);
    if (referrerId) await deleteReferrerViaApi(authed, referrerId);
    // Best effort: the seeded unsubscribed address (the block-gate test).
    const resp = await authed.post("/api/admin/emails/unsubscribes/resubscribe", { data: { email: GONE_EMAIL } });
    if (resp.status() !== 204 && resp.status() !== 404) {
      console.log(`cleanup resubscribe: ${resp.status()}`);
    }
    await authed.dispose();
  });

  test("admin sends a custom email from the family detail page", async ({ browser }) => {
    test.skip(!familyId || !familyUserId, "setup incomplete");

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto(`/admin/families/${familyId}/people`);
    await expect(page.getByRole("heading", { name: "Family & People" })).toBeVisible();

    /* Open the composer from the header toolbar */
    await page.getByRole("button", { name: "Send email" }).click();
    await expect(page.getByRole("heading", { name: "Send email" })).toBeVisible();

    /* Recipient is prefilled from the family contact user's email */
    /* exact: true — the "Recipient email" free-text field (shown when "Other…"
       is selected) shares a prefix of this label and would violate strict mode */
    await expect(page.getByLabel("Recipient", { exact: true })).toHaveValue(FAMILY_USER_EMAIL);

    /* Fill subject + message and check the live preview mirrors them */
    await page.getByLabel("Subject (optional)").fill(SUBJECT);
    await page.getByLabel("Message").fill(MESSAGE);
    await expect(page.getByText(`To: ${FAMILY_USER_EMAIL}`)).toBeVisible();
    /* getByRole("paragraph") — getByText would also match the Message textarea */
    await expect(page.getByRole("paragraph").filter({ hasText: MESSAGE })).toBeVisible();

    /* exact: true — the header "Send email" button also matches /Send/ */
    await page.getByRole("button", { name: "Send", exact: true }).click();

    /* Success toast, dialog closes */
    await expect(page.getByRole("alert").filter({ hasText: "Email sent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Send email" })).not.toBeVisible();

    await context.close();
  });

  test("a send with a Cc shows the envelope in the preview, and the log row carries the saved subject and body", async ({ browser, request }) => {
    // The configured From line (env-driven — read from the server, not hardcoded)
    const api = await loginViaApi(request);
    const senderResp = await api.get("/api/admin/emails/sender");
    if (!senderResp.ok()) throw new Error(`sender endpoint failed (${senderResp.status()})`);
    const sender = (await senderResp.json()) as { from_name: string; from_email: string };
    await api.dispose();

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/emails");
    await page.getByRole("button", { name: "+ Compose" }).click();
    await expect(page.getByRole("heading", { name: "Send email" })).toBeVisible();

    await page.getByLabel("Recipient", { exact: true }).fill(FAMILY_USER_EMAIL);
    await page.getByLabel("Subject (optional)").fill(SUBJECT_CC);
    await page.getByLabel("Message").fill(MESSAGE);

    /* Open the optional Cc/Bcc section and add a Cc
       (exact — "Cc (optional)" is a substring of "Bcc (optional)") */
    await page.getByText("Cc / Bcc").click();
    await page.getByLabel("Cc (optional)", { exact: true }).fill(CC_EMAIL);

    /* The preview's envelope: From, To (+ subject), and Cc lines */
    await expect(page.getByText(`From: ${sender.from_name} <${sender.from_email}>`)).toBeVisible();
    await expect(page.getByText(`To: ${FAMILY_USER_EMAIL} — Subject: ${SUBJECT_CC}`)).toBeVisible();
    await expect(page.getByText(`Cc: ${CC_EMAIL}`)).toBeVisible();

    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Email sent" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Send email" })).not.toBeVisible();

    /* Enable the Subject column (hidden by default) so the saved subject
       shows in its column — recipient + subject keeps the row unique, the
       first test sent to the same recipient. */
    await enableSubjectColumn(page);

    /* The log row now shows the saved subject in its column. */
    const row = page.getByRole("row").filter({ hasText: FAMILY_USER_EMAIL }).filter({ hasText: SUBJECT_CC });
    await expect(row).toBeVisible();
    await expect(row).toContainText(SUBJECT_CC);

    /* View opens the saved email: envelope + body, rendered as the recipient saw it */
    await row.getByRole("button", { name: "View" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(`To: ${FAMILY_USER_EMAIL} — Subject: ${SUBJECT_CC}`);
    await expect(dialog).toContainText(`Cc: ${CC_EMAIL}`);
    await expect(dialog).toContainText(MESSAGE);

    await context.close();
  });

  test("a send is blocked when a Cc address has unsubscribed — the toast names it, and the attempt is logged failed", async ({ browser, request }) => {
    // Seed the block through the real public unsubscribe path
    await unsubscribeViaPublicApi(request, GONE_EMAIL);

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/emails");
    await page.getByRole("button", { name: "+ Compose" }).click();
    await expect(page.getByRole("heading", { name: "Send email" })).toBeVisible();

    /* Recipient is fine; the Cc is the unsubscribed one — the whole send is
       blocked (no partial delivery) and the exact address is named. */
    await page.getByLabel("Recipient", { exact: true }).fill(PLAIN_EMAIL);
    await page.getByLabel("Message").fill(MESSAGE);
    await page.getByText("Cc / Bcc").click();
    /* exact — "Cc (optional)" is a substring of "Bcc (optional)" */
    await page.getByLabel("Cc (optional)", { exact: true }).fill(GONE_EMAIL);

    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: `Send skipped — ${GONE_EMAIL} has unsubscribed` })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Send email" })).not.toBeVisible();

    /* The blocked attempt is still logged (failed — unsubscribed) */
    const row = await findRowInTable(page, PLAIN_EMAIL);
    expect(row).not.toBeNull();
    await expect(row as Locator).toContainText("Failed — unsubscribed");

    await context.close();
  });

  test("a send with an invalid Cc fails, and the error toast names the Cc — not the recipient", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/emails");
    await page.getByRole("button", { name: "+ Compose" }).click();
    await expect(page.getByRole("heading", { name: "Send email" })).toBeVisible();

    /* .test passes the app's looser address validation, so it is only
       rejected by the mail layer at send time — the toast must name the Cc
       part (the recipient is fine), not blame the recipient. */
    const invalidCc = `e2e-mail-bad-${suffix}@example.test`;
    await page.getByLabel("Recipient", { exact: true }).fill(PLAIN_EMAIL);
    await page.getByLabel("Message").fill(MESSAGE);
    await page.getByText("Cc / Bcc").click();
    await page.getByLabel("Cc (optional)", { exact: true }).fill(invalidCc);

    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: `invalid address: Cc ${invalidCc}` })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Send email" })).not.toBeVisible();

    await context.close();
  });

  test("the referrer can be picked from the recipient dropdown", async ({ browser }) => {
    test.skip(!referrerId || !familyId, "setup incomplete");

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto(`/admin/families/${familyId}/people`);
    await expect(page.getByRole("heading", { name: "Family & People" })).toBeVisible();

    /* Open the composer from the header toolbar */
    await page.getByRole("button", { name: "Send email" }).click();
    await expect(page.getByRole("heading", { name: "Send email" })).toBeVisible();

    /* Recipient is prefilled from the family contact user's email */
    await expect(page.getByLabel("Recipient", { exact: true })).toHaveValue(FAMILY_USER_EMAIL);

    /* The referrer option arrives with the lazy referrer fetch */
    const referrerEmail = `e2e-mail-ref-${suffix}@example.com`;
    const referrerOption = page.getByRole("option", { name: `Referrer — ${referrerEmail}` });
    await expect(referrerOption).toBeAttached();
    await page.getByLabel("Recipient", { exact: true }).selectOption(referrerEmail);

    /* Selecting it switches the recipient to the referrer's email */
    await expect(page.getByLabel("Recipient", { exact: true })).toHaveValue(referrerEmail);

    /* The family contact stays offered as a switchable option too */
    await expect(page.getByRole("option", { name: `Family contact — ${FAMILY_USER_EMAIL}` })).toBeAttached();
    await expect(page.getByRole("option", { name: "Other…" })).toBeAttached();

    /* Close without sending — keeps the sent-log assertions unambiguous */
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("heading", { name: "Send email" })).not.toBeVisible();

    await context.close();
  });

  test("the panel parks into a rail and restores without losing the draft", async ({ browser }) => {
    test.skip(!familyId, "setup incomplete");

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto(`/admin/families/${familyId}/people`);
    await expect(page.getByRole("heading", { name: "Family & People" })).toBeVisible();
    await page.getByRole("button", { name: "Send email" }).click();
    await expect(page.getByRole("heading", { name: "Send email" })).toBeVisible();

    await page.getByLabel("Message").fill("A draft worth keeping");

    /* Drag the left edge past the min width, beyond the park-grace zone */
    const handle = page.getByRole("slider", { name: "Resize panel" });
    const box = await handle.boundingBox();
    if (!box) throw new Error("Resize panel handle not visible");
    const viewport = page.viewportSize()!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(viewport.width - 350, box.y + box.height / 2, { steps: 8 });
    await expect(page.getByText("Release to park")).toBeVisible();
    await page.mouse.up();

    /* Parked: slim rail, form hidden */
    await expect(page.getByRole("dialog")).toHaveCSS("width", "56px");
    expect(await page.getByLabel("Message").count()).toBe(0);

    /* Double-click the edge to restore — previous width and draft intact */
    await handle.dblclick();
    await expect(page.getByRole("dialog")).toHaveCSS("width", "520px");
    await expect(page.getByLabel("Message")).toHaveValue("A draft worth keeping");

    await context.close();
  });

  test("the custom email is logged on the Emails page", async ({ browser }) => {
    test.skip(!familyId, "setup incomplete");

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/emails");
    await expect(page.getByRole("heading", { name: "Emails" })).toBeVisible();

    /* Narrow to custom messages so the row is unambiguous (recipient +
       subject — an earlier test sent to the same recipient). Subject is
       hidden by default — enable it first. */
    await page.getByLabel("Kind filter").selectOption({ label: "Custom Message" });
    await enableSubjectColumn(page);

    const row = page.getByRole("row").filter({ hasText: FAMILY_USER_EMAIL }).filter({ hasText: SUBJECT });
    await expect(row).toBeVisible();
    await expect(row).toContainText("Custom Message");
    await expect(row).toContainText("Sent");

    await context.close();
  });
});
