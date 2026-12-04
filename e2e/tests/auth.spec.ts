/**
 * Authentication flows — login, logout, root redirects, already-logged-in page.
 *
 * These tests use unauthenticated contexts (no storageState).
 * Role-based access control tests live in role-guards.spec.ts.
 */
import { test, expect, request as playwrightRequest } from "@playwright/test";
import { loginAsAdmin, loginAsReferrer, loginAsFamily, logout } from "../helpers/auth";
import { getAdminEmail, getAdminPassword, getBaseUrl, getSecretKey } from "../helpers/env";
import { makeExpiredAccessToken } from "../helpers/jwt";

test.describe("Authentication", () => {
  test("login with valid admin credentials redirects to dashboard", async ({ page }) => {
    await loginAsAdmin(page);
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("login with valid referrer credentials redirects to dashboard", async ({ page }) => {
    await loginAsReferrer(page);
    await expect(page).toHaveURL(/\/dashboard/);
    /* Referrers now land on the main /dashboard */
  });

  test("login with valid family credentials redirects to family dashboard", async ({ page }) => {
    await loginAsFamily(page);
    await expect(page).toHaveURL(/\/family\/dashboard/);
  });

  test("login with invalid credentials shows error", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("wrong@example.com");
    await page.getByLabel("Password", { exact: true }).fill("wrongpassword");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByText("Incorrect email or password")).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("logout clears session and redirects to login", async ({ page }) => {
    /* Login first */
    await loginAsAdmin(page);
    await expect(page).toHaveURL(/\/dashboard/);

    /* Click Sign out */
    await logout(page);

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });

  test("page reload with expired access token stays logged in via refresh token", async ({ page }) => {
    await loginAsAdmin(page);
    await expect(page).toHaveURL(/\/dashboard/);

    // Id + role of the logged-in user, from the live session.
    const me = (await (await page.request.get("/api/auth/me")).json()) as { id: number; role: string };

    // Replace the access-token cookie with a correctly signed but EXPIRED
    // JWT — the state the browser is in after the 30-minute access-token
    // window lapses while the refresh token is still valid.
    const expiredToken = await makeExpiredAccessToken(getSecretKey(), me.id, me.role);
    await page.context().addCookies([
      {
        name: "access_token",
        value: expiredToken,
        domain: new URL(getBaseUrl()).hostname,
        path: "/",
        httpOnly: true,
        sameSite: "Lax",
      },
    ]);

    // On reload the /me check 401s; the app must silently refresh (valid
    // refresh-token cookie) and keep the user on the dashboard instead of
    // redirecting to /login. Wait for the settled dashboard content first —
    // the URL can still read /dashboard during boot before a redirect.
    await page.reload();
    /* The role badge, not the text "Admin": the committed test admin
     * (admin@example.com) has the display name "Admin", so getByText("Admin")
     * would match both the profile name and the badge (strict-mode violation). */
    const roleBadge = page.getByTestId("role-badge");
    await expect(roleBadge).toBeVisible({ timeout: 15_000 });
    await expect(roleBadge).toHaveText("Admin");
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("root redirect sends admin to dashboard", async ({ page }) => {
    await loginAsAdmin(page);
    /* Now navigate to root */
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("root redirect sends referrer to main dashboard", async ({ page }) => {
    await loginAsReferrer(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard/);
    /* DashboardRedirect now sends referrers to /dashboard */
    await expect(page.getByRole("heading", { name: "Welcome back!" })).toBeVisible({ timeout: 10_000 });
  });

  test("root redirect sends family to family dashboard", async ({ page }) => {
    await loginAsFamily(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/family\/dashboard/);
    /* DashboardRedirect sends families to /family/dashboard */
    await expect(page.getByRole("heading", { name: "Family Dashboard" })).toBeVisible({ timeout: 10_000 });
  });

  test("authenticated user visiting /login sees Already Logged In page", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/login");
    await expect(page.getByText("You're already logged in")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("button", { name: "Go to dashboard" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  });

  test("authenticated user visiting /register-family sees Already Logged In page", async ({ page }) => {
    await loginAsReferrer(page);
    await page.goto("/register-family");
    await expect(page.getByText("You're already logged in")).toBeVisible({ timeout: 10_000 });
  });

  test("Already Logged In page — Go to dashboard navigates to role dashboard", async ({ page }) => {
    await loginAsReferrer(page);
    await page.goto("/register-family");
    await expect(page.getByText("You're already logged in")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Go to dashboard" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByRole("heading", { name: "Welcome back!" })).toBeVisible({ timeout: 10_000 });
  });

  test("Already Logged In page — Log out redirects to login", async ({ page }) => {
    await loginAsFamily(page);
    await page.goto("/login");
    await expect(page.getByText("You're already logged in")).toBeVisible({ timeout: 10_000 });
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });

  test("two concurrent refreshes with the same token both succeed (tab race)", async () => {
    /* Browser cookie jars are shared across tabs: two tabs whose access
     * tokens just expired both fire /refresh with the same pre-rotation
     * refresh token. Without the grace window, the loser of the race gets
     * 401 (session ended) and is logged out. Both must succeed. */
    const loginCtx = await playwrightRequest.newContext({ baseURL: getBaseUrl() });
    const login = await loginCtx.post("/api/auth/login", {
      data: { email: getAdminEmail(), password: getAdminPassword() },
    });
    expect(login.ok()).toBeTruthy();
    const sharedToken = (login.headers()["set-cookie"] ?? "").match(/refresh_token=([^;,\s]+)/)?.[1];
    expect(sharedToken).toBeTruthy();
    await loginCtx.dispose();

    /* Two independent contexts, both pinned to the same pre-rotation token.
     * Pin via an explicit Cookie header (APIRequestContext also has a cookie
     * jar, but the header keeps the pinned token visible in one place). */
    const cookieHeader = { Cookie: `refresh_token=${sharedToken}` };
    const [ctxA, ctxB] = await Promise.all([
      playwrightRequest.newContext({ baseURL: getBaseUrl() }),
      playwrightRequest.newContext({ baseURL: getBaseUrl() }),
    ]);

    const results = await Promise.all(
      [ctxA, ctxB].map(async (ctx) => {
        const resp = await ctx.post("/api/auth/refresh", { headers: cookieHeader });
        await ctx.dispose();
        return resp.ok();
      }),
    );

    expect(results).toEqual([true, true]);
  });
});

test.describe("Unified header", () => {
  test("guest: section nav, sign in link, and title link to /home", async ({ page }) => {
    await page.goto("/families");

    await expect(page.getByRole("link", { name: "How it works" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Our mission" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Kindness is Magic" })).toHaveAttribute("href", "/home");
    await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  });

  test("guest on /home: title is a scroll-to-top button", async ({ page }) => {
    await page.goto("/home");

    await expect(page.getByRole("button", { name: "Kindness is Magic" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("signed in: title links to the role home, sign out present, section nav hidden", async ({ page }) => {
    await loginAsFamily(page);
    await expect(page).toHaveURL(/\/family\/dashboard/);

    await expect(page.getByRole("link", { name: "Kindness is Magic" })).toHaveAttribute("href", "/family/dashboard");
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await expect(page.getByRole("link", { name: "How it works" })).toHaveCount(0);
  });

  test("signed in: sign out is available on non-dashboard app pages too", async ({ page }) => {
    await loginAsAdmin(page);
    await page.goto("/admin/deadlines");
    await expect(page.getByRole("heading", { name: "Event Deadlines" })).toBeVisible({ timeout: 10_000 });

    await logout(page);
    await expect(page).toHaveURL(/\/login/);
  });
});
