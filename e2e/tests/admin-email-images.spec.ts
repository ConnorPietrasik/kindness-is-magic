/**
 * Admin email images — the picture library and the markers that put a picture
 * inside an email an admin writes.
 *
 * Covers the whole loop the feature exists for: upload a photo of somewhere
 * (here, a dropoff location), drop it into a composed email, and see it in
 * the sent-email log; then the same for a campaign.
 *
 * Self-contained: the pictures and the campaign are created through the API in
 * setup (or through the UI, where uploading *is* the thing under test) and
 * cleaned up in afterAll — only what this spec created. Deleting a picture is
 * a hard delete, so cleanup leaves the library's list clean; the emails this
 * spec sent keep their stored body and simply render without the picture.
 */
import { test, expect } from "@playwright/test";
import type { APIRequestContext, Page } from "@playwright/test";
import { getBaseUrl } from "../helpers/env";
import { loginViaApi } from "../helpers/api";

const suffix = Math.random().toString(36).slice(2, 8);
const IMAGE_LABEL = `E2E dropoff ${suffix}`;
const RENAME_TARGET = `E2E blue house ${suffix}`;
// The file's name only seeds the upload prompt's pre-fill; the name the
// admin confirms there is what the library stores — and it carries the
// run's suffix so re-runs don't collide.
const FILE_STEM = `e2e parking lot ${suffix}`;
const UPLOAD_NAME = `E2E gift dropoff ${suffix}`;
const SUBJECT = `E2E image email ${suffix}`;
const MESSAGE = `Gifts can go to the door marked ${suffix}.`;

/**
 * A 1x1 PNG. Small enough to upload untouched (the browser only downscales
 * files over ~800 KB) and a real image, so the server's format sniff accepts
 * it — the point of the test is the flow, not a big file.
 */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==";
const PNG_BYTES = Buffer.from(PNG_BASE64, "base64");

/** An uploaded picture, as the library API returns it. */
interface LibraryImage {
  id: number;
  url_token: string;
  label: string;
}

/** Upload a picture through the library API (setup for the flows, not the UI test). */
async function uploadImageViaApi(api: APIRequestContext, label: string): Promise<LibraryImage> {
  const resp = await api.post("/api/admin/email-images", {
    data: { label, data_base64: PNG_BASE64 },
  });
  if (!resp.ok()) throw new Error(`image upload failed (${resp.status()})`);
  return (await resp.json()) as LibraryImage;
}

/** Delete a picture again — best effort, for cleanup. */
async function deleteImageViaApi(api: APIRequestContext, id: number): Promise<void> {
  const resp = await api.delete(`/api/admin/email-images/${id}`);
  if (!resp.ok()) console.log(`cleanup delete ${id}: ${resp.status()}`);
}

/** The admin Emails page's Images tab. */
async function openImagesTab(page: Page): Promise<void> {
  await page.goto("/admin/emails?tab=images");
  await expect(page.getByRole("heading", { name: "Emails" })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Images" })).toHaveAttribute("aria-selected", "true");
}

test.describe.serial("Admin email images", () => {
  const created: number[] = [];
  let seeded: LibraryImage | undefined;
  let campaignId: number | undefined;

  test.beforeAll(async ({ request }) => {
    const api = await loginViaApi(request);
    seeded = await uploadImageViaApi(api, IMAGE_LABEL);
    created.push(seeded.id);
    await api.dispose();
  });

  test.afterAll(async ({ request }) => {
    const api = await loginViaApi(request);
    if (campaignId) {
      // A draft is the only deletable state — cancel-then-leave otherwise.
      const resp = await api.delete(`/api/admin/email-campaigns/${campaignId}`);
      if (!resp.ok()) console.log(`cleanup campaign: ${resp.status()}`);
    }
    for (const id of created) await deleteImageViaApi(api, id);
    await api.dispose();
  });

  test("uploads, renames, and deletes a picture on the Images tab", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();
    await openImagesTab(page);

    /* Upload through the real file input — this is the upload path */
    await page.setInputFiles('input[type="file"]', {
      name: `${FILE_STEM}.png`,
      mimeType: "image/png",
      buffer: PNG_BYTES,
    });

    /* The name prompt comes before the upload, pre-filled from the file's stem */
    const nameInput = page.getByRole("textbox", { name: "Name" });
    await expect(nameInput).toHaveValue(FILE_STEM);
    await nameInput.fill(UPLOAD_NAME);
    await page.getByRole("dialog").getByRole("button", { name: "Upload" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Image uploaded" })).toBeVisible();

    /* The picture lands under the name the prompt confirmed */
    await expect(page.getByAltText(UPLOAD_NAME)).toBeVisible();

    /* Rename it (the card action still works for pictures already stored) */
    const card = page.locator("li").filter({ has: page.getByAltText(UPLOAD_NAME) });
    await card.getByRole("button", { name: "Rename" }).click();
    // A role, not a label: the dialog's own accessible name is also "Rename image".
    await page.getByRole("textbox", { name: "Name" }).fill(RENAME_TARGET);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByAltText(RENAME_TARGET)).toBeVisible();

    /* Delete it — the confirmation says an email already using it loses it */
    const renamed = page.locator("li").filter({ has: page.getByAltText(RENAME_TARGET) });
    await renamed.getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText(/friendly placeholder instead of the picture/)).toBeVisible();
    await page.getByRole("button", { name: "Yes, delete" }).click();
    await expect(page.getByAltText(RENAME_TARGET)).toHaveCount(0);
    /* The seeded picture (the one the other tests insert) is untouched */
    await expect(page.getByAltText(IMAGE_LABEL)).toBeVisible();

    await context.close();
  });

  test("inserts a picture into a composed email and shows it in the sent log", async ({ browser }) => {
    test.skip(!seeded, "setup incomplete");

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();
    await page.goto("/admin/emails");

    await page.getByRole("button", { name: "+ Compose" }).click();
    await expect(page.getByRole("heading", { name: "Send email" })).toBeVisible();

    await page.getByLabel("Recipient", { exact: true }).fill(`e2e-images-${suffix}@example.com`);
    await page.getByLabel("Subject (optional)").fill(SUBJECT);
    await page.getByLabel("Message").fill(MESSAGE);

    /* Insert the picture from the picker */
    await page.getByRole("button", { name: "+ Insert image" }).click();
    await expect(page.getByRole("dialog", { name: "Insert image" })).toBeVisible();
    await page.getByAltText(IMAGE_LABEL).click();

    /* The marker landed in the message and the preview shows the picture */
    await expect(page.getByLabel("Message")).toContainText(`{{image:${seeded!.url_token}}}`);
    await expect(page.getByAltText(IMAGE_LABEL)).toBeVisible();

    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Email sent" })).toBeVisible();

    /* The log's drill-in shows the picture the recipient would have seen */
    await page.getByRole("button", { name: "Table settings" }).click();
    await page.getByLabel("Subject", { exact: true }).check();
    await page.getByRole("button", { name: "Apply" }).click();
    const row = page.getByRole("row").filter({ hasText: SUBJECT });
    await row.getByRole("button", { name: "View" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(MESSAGE);
    await expect(dialog.getByAltText(IMAGE_LABEL)).toBeVisible();

    await context.close();
  });

  test("serves a library picture without a session, and a placeholder for a dead token", async ({ request }) => {
    test.skip(!seeded, "setup incomplete");

    // A mail client has no cookie jar — the unguessable token is the gate.
    const served = await request.get(`${getBaseUrl()}/api/email-images/${seeded!.url_token}`);
    expect(served.ok()).toBeTruthy();
    expect(served.headers()["content-type"]).toBe("image/png");

    // A token that names nothing serves the placeholder as a 200, so mail
    // clients render it instead of a broken-image icon.
    const missing = await request.get(`${getBaseUrl()}/api/email-images/notarealtoken`);
    expect(missing.status()).toBe(200);
    expect(missing.headers()["content-type"]).toBe("image/jpeg");
  });

  test("a campaign carrying a picture shows it in the campaign detail", async ({ browser, request }) => {
    test.skip(!seeded, "setup incomplete");

    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/emails?tab=campaigns");
    await page.getByRole("button", { name: /New campaign/ }).click();
    await expect(page.getByRole("dialog", { name: "New email campaign" })).toBeVisible();

    await page.getByRole("checkbox", { name: "Admins" }).check();
    await page.getByLabel("Subject").fill(`E2E image campaign ${suffix}`);
    await page.getByLabel("Message").fill(`Where to drop gifts:\n{{image:${seeded!.url_token}}}`);

    /* The dialog previews the picture before anything is queued */
    await expect(page.getByAltText(IMAGE_LABEL)).toBeVisible();

    await page.getByRole("button", { name: "Save as draft" }).click();
    await expect(page.getByRole("alert").filter({ hasText: /Draft saved/ })).toBeVisible();

    /* Open the draft (clicking the row opens the detail): the stored message
       renders the picture, not the marker */
    await page.getByRole("row").filter({ hasText: `E2E image campaign ${suffix}` }).click();
    await expect(page.getByRole("heading", { name: `E2E image campaign ${suffix}` })).toBeVisible();
    await expect(page.getByAltText(IMAGE_LABEL)).toBeVisible();

    /* Remember it for cleanup (a draft is deletable) */
    const listResp = await (await loginViaApi(request)).get("/api/admin/email-campaigns");
    const list = (await listResp.json()) as { campaigns: { id: number; subject: string }[] };
    campaignId = list.campaigns.find((c) => c.subject === `E2E image campaign ${suffix}`)?.id;

    await context.close();
  });

  test("a campaign rejects a message that names a picture the library doesn't have", async ({ browser }) => {
    const context = await browser.newContext({ storageState: "storage/admin.json" });
    const page = await context.newPage();

    await page.goto("/admin/emails?tab=campaigns");
    await page.getByRole("button", { name: /New campaign/ }).click();
    await page.getByRole("checkbox", { name: "Admins" }).check();
    await page.getByLabel("Subject").fill(`E2E stale marker ${suffix}`);
    await page.getByLabel("Message").fill("Look:\n{{image:tok_missing00}}");

    /* The dialog blocks the save and says why */
    await expect(page.getByText(/no longer in the library/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save as draft" })).toBeDisabled();

    await context.close();
  });
});
