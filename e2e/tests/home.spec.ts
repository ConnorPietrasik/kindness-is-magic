/** Home brochure (/home) — public flows only. */
import { test, expect } from "@playwright/test";
import { loginAsAdmin } from "../helpers/auth";

/**
 * Pinned external URLs — the user-facing contract for the footer (a wrong
 * constant in the app must fail this test, not be absorbed by it).
 * Pinned here, not imported from the app: keep in sync with
 * frontend/src/lib/links.ts, the source of truth for the app itself.
 */
const DONATE_URL = "https://www.zeffy.com/en-US/donation-form/kindness-is-magic-holiday-program";
const INSTAGRAM_URL = "https://www.instagram.com/queenelfjenn/";
const FACEBOOK_URL = "https://www.facebook.com/people/Kindness-is-Magic/61580617419642/";

const LEGAL_PAGES = [
  { link: "Privacy Policy", path: "/privacy", heading: "Privacy Policy" },
  { link: "Financials", path: "/financials", heading: "Financials" },
] as const;

test.describe("Home brochure (public)", () => {
  test("unauthenticated / lands on /home with the hero heading", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });
  });

  test("Choose a family to sponsor navigates to the public browse page", async ({ page }) => {
    await page.goto("/home");
    /* The label appears in the hero and the closing band — click the first */
    await page.getByRole("link", { name: "Choose a family to sponsor" }).first().click();
    await expect(page).toHaveURL(/\/families/);
    await expect(page.getByRole("heading", { name: "Families Needing Gifts" })).toBeVisible({ timeout: 10_000 });
  });

  test("header title on /families links back to /home", async ({ page }) => {
    await page.goto("/families");
    const title = page.getByRole("link", { name: "Kindness is Magic" });
    await expect(title).toBeVisible({ timeout: 10_000 });
    await expect(title).toHaveAttribute("href", "/home");
    await title.click();
    await expect(page).toHaveURL(/\/home$/);
  });

  test("header title on /home scrolls to the top", async ({ page }) => {
    await page.goto("/home");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

    await page.getByRole("button", { name: "Kindness is Magic" }).click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("section nav anchors the brochure and scrolls to the section", async ({ page }) => {
    await page.goto("/home");
    await page.locator("header").getByRole("link", { name: "How it works" }).click();
    await expect(page).toHaveURL(/\/home#how-it-works/);
    await expect(page.getByRole("heading", { name: "How it works", level: 2 })).toBeInViewport({ timeout: 5_000 });
  });

  test("hero Donate button links to the external donate page", async ({ page }) => {
    await page.goto("/home");
    // The closing band and footer have same-named links — scope to the hero (first section)
    const donate = page.locator("section").first().getByRole("link", { name: "Donate" });
    await expect(donate).toHaveAttribute("href", DONATE_URL);
    await expect(donate).toHaveAttribute("target", "_blank");
  });

  test("section nav is hidden on narrow viewports", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto("/home");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });
    // Below the sm breakpoint the nav collapses so the title and auth actions fit
    await expect(page.locator("header").getByRole("link", { name: "How it works" })).not.toBeVisible();
  });

  test("footer legal links lead to their pages", async ({ page }) => {
    await page.goto("/home");
    for (const { link, path, heading } of LEGAL_PAGES) {
      await page.locator("footer").getByRole("link", { name: link }).click();
      await expect(page).toHaveURL(path);
      await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    }
  });

  test("footer Sponsor Guide, clicked from the bottom of the brochure, lands at the top of the guide", async ({
    page,
  }) => {
    await page.goto("/home");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });

    /* SPA navigation keeps the scroll position, so the guide must be
       explicitly reset to the top — verify from a deep spot in the brochure. */
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);

    await page.locator("footer").getByRole("link", { name: "Sponsor Guide" }).click();
    await expect(page).toHaveURL(/\/help\/donor$/);
    await expect(page.getByRole("heading", { level: 1, name: "Sponsor Guide" })).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("footer Donate and social links use the exact external URLs", async ({ page }) => {
    await page.goto("/home");
    const footer = page.locator("footer");

    const donate = footer.getByRole("link", { name: "Donate" });
    await expect(donate).toHaveAttribute("href", DONATE_URL);
    await expect(donate).toHaveAttribute("target", "_blank");

    await expect(footer.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", INSTAGRAM_URL);
    await expect(footer.getByRole("link", { name: "Facebook" })).toHaveAttribute("href", FACEBOOK_URL);
  });

  test("authenticated visitor still sees the brochure, header links to the role home", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/home");
    await expect(page).toHaveURL(/\/home/);
    /* No redirect away — the brochure renders for everyone */
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 10_000 });
    /* The centred title (not a separate Dashboard link) leads back to the role home */
    await expect(page.getByRole("link", { name: "Kindness is Magic" })).toHaveAttribute("href", "/dashboard");
    await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  });

  test("signed-in app pages show the footer, whose Home link returns to the brochure", async ({ page }) => {
    await loginAsAdmin(page);
    const footerHome = page.locator("footer").getByRole("link", { name: "Home" });
    await expect(footerHome).toBeVisible({ timeout: 10_000 });

    await footerHome.click();
    await expect(page).toHaveURL(/\/home$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
