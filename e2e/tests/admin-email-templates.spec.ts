/**
 * Admin email templates — the Emails page's Templates tab shows an example of
 * every email the app sends, grouped by who receives it, and any one entry can
 * be deep-linked (?tab=templates&template=<key>) — the sent log's drill-in
 * links there for the rows whose body isn't stored.
 *
 * Read-only: the tab renders a static server registry (no sends, no rows), so
 * there is nothing to seed or clean up. Entries are addressed by their
 * registry key (the payload's stable identifier) — several labels share a
 * prefix ("Referrer invite" and "Referrer invite reminder"), so name matching
 * would be ambiguous.
 */
import { test, expect } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

const STORAGE_ADMIN = "storage/admin.json";
const STORAGE_REFERRER = "storage/referrer.json";

/** One template's expand/collapse button, keyed by its registry key. */
const entry = (page: Page, key: string): Locator => page.locator(`button[aria-controls="email-template-${key}"]`);

test.describe("Admin email templates", () => {
  test("the Templates tab lists the templates grouped by recipient", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/emails?tab=templates");
    await expect(page.getByRole("heading", { name: "Emails" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Templates" })).toHaveAttribute("aria-selected", "true");

    // Freeform sends have no template — the tab says so rather than looking broken.
    await expect(page.getByText(/Custom messages and campaigns aren't listed/)).toBeVisible();

    // Every group the registry files templates under is present, in order.
    const groups = await page.getByRole("heading", { level: 3 }).allTextContents();
    expect(groups).toEqual(["Referrers", "Families", "Donors and sponsors", "Anyone with an account", "Staff"]);

    // A template from each group is listed.
    for (const [key, label] of [
      ["referrer-invite", "Referrer invite"],
      ["family-invite", "Family invite"],
      ["claim-confirmation", "Sponsorship confirmation"],
      ["password-reset", "Password reset"],
      ["large-cash-order-notice", "Large cash order"],
    ] as const) {
      await expect(entry(page, key)).toContainText(label);
    }

    await context.close();
  });

  test("opening a template renders its example in a sandboxed frame", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/emails?tab=templates");
    const button = entry(page, "claim-confirmation");
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "false");

    await button.click();

    await expect(button).toHaveAttribute("aria-expanded", "true");

    // The server's document, chrome and all — not a React re-implementation.
    const frame = page.frameLocator("iframe[title='Sponsorship confirmation preview']");
    await expect(frame.locator("h1")).toHaveText("Kindness Is Magic");
    await expect(frame.getByRole("link", { name: "Print Wish Cards" })).toBeAttached();

    // Sandboxed: no scripts, no same-origin, no navigation — a template's
    // markup can render, but it cannot do anything.
    await expect(page.locator("iframe[title='Sponsorship confirmation preview']")).toHaveAttribute("sandbox", "");

    await context.close();
  });

  test("a ?template= deep link opens that entry and scrolls to it", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/emails?tab=templates&template=payment-expired");

    // Open on arrival — no click needed — and the rest of the list stays collapsed
    const focused = entry(page, "payment-expired");
    await expect(focused).toHaveAttribute("aria-expanded", "true");
    await expect(entry(page, "referrer-invite")).toHaveAttribute("aria-expanded", "false");

    // Scrolled into view, clear of the sticky header. The scroll target is
    // the entry's panel (which carries the scroll margin), not the toggle button
    // above it — the button's top rides up under the header by design.
    //
    // Measured against the bar rather than a literal: the panel's scroll margin
    // *is* the header's height, so it lands exactly on the bar's bottom edge.
    const headerBottom = await page.evaluate(() => document.querySelector("header")!.getBoundingClientRect().bottom);
    const panel = page.locator("#email-template-payment-expired");
    await expect(panel).toBeInViewport();
    await expect
      .poll(async () => (await panel.boundingBox())?.y ?? -1, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(headerBottom);

    await context.close();
  });

  test("searching narrows the list", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_ADMIN });
    const page = await context.newPage();

    await page.goto("/admin/emails?tab=templates");
    await page.getByLabel("Search templates").fill("payment window");

    await expect(entry(page, "payment-expired")).toBeVisible();
    await expect(entry(page, "referrer-invite")).toHaveCount(0);

    await context.close();
  });

  test("a non-admin cannot reach the tab", async ({ browser }) => {
    const context = await browser.newContext({ storageState: STORAGE_REFERRER });
    const page = await context.newPage();

    await page.goto("/admin/emails?tab=templates");
    // ProtectedRoute sends a non-admin to their role's dashboard.
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByRole("tab", { name: "Templates" })).toHaveCount(0);

    await context.close();
  });
});
