# Frontend — Agent Instructions

## TypeScript

- Never use `any`. Use `unknown` and narrow, or import the correct type from `src/types/`.
- Explicitly type exported functions, hooks, and APIs. Infer local variable types when obvious.

## Server State

All remote data goes through React Query. `useState` is only for local UI state (form drafts, open menus, etc.). Never duplicate server data in component state.
- **Exception:** `CartContext` holds the donor's uncommitted cart (localStorage draft data; committed claims go through React Query).

## API Layer (`src/lib/api.ts`)

- All API calls live here. Do not call Axios directly from pages or components.
- Use the typed helpers (`apiGet`, `apiPost`, `apiPatch`, `apiPut`, `apiDelete`) — they auto-extract `response.data`.
- **Exception:** `loginRequest` returns the full `AxiosResponse` so `AuthContext` can destructure `{ data }`. Do not change this.
- Public endpoints (family browsing, donor registration) use the same Axios instance — no separate unauthenticated client.
- Create functions in `api.ts` wrap payloads with `normalizePayload()` (empty strings → `null` on nullable fields).
- For update operations, call `normalizeUpdatePayload(formData, original)` **in the page/component** to build a minimal patch payload (omits unchanged fields), then pass the result to the api update function — `api.ts` update functions do not normalize.

## Query Keys (`src/lib/queryKeys.ts`)

All query keys are defined here as `as const` arrays (some as factory functions returning them, e.g. `referrerFamilyDetail(id)`). Reference these exports instead of inline string arrays. This ensures mutations can invalidate the right caches.

## Authentication

- **Cookie-based auth** (HttpOnly cookies), not JWT in localStorage.
- On `401`, the Axios interceptor attempts a silent refresh via `POST /api/auth/refresh` with thundering-herd protection (single in-flight refresh, pending 401s retry afterward).
- If refresh fails, the interceptor dispatches `onFailedRefresh` — `AuthContext` clears user and navigates to `/login` (no hard redirect).
- `AuthContext.setUser(user)` is for endpoints that auto-log the user in (e.g. referrer/family self-registration via invite, donor self-registration). Call it after a successful registration to set the session without a page reload.
- `AuthContext` exposes role booleans (`isAdmin`, `isReferrer`, `isFamily`) and `isClaimCapable` (admin/referrer/purchaser/donor).

## React Query Rules

- Use the hook's `isLoading`/`isError`/`data` — no manual request flags.
- Mutations must invalidate affected queries after success. See `useCrudManager` for the pattern.
- **Cascade invalidation:** when a mutation affects multiple resources, invalidate all affected query keys (e.g. family delete also invalidates the people list).

## Shared Patterns

- **`useCrudManager`** (`src/hooks/useCrudManager.ts`) — encapsulates list/detail CRUD. Reuse it instead of duplicating CRUD state management.
- **`HierarchicalManage`** (`src/components/HierarchicalManage.tsx`) — wraps `useCrudManager` for parent-detail + child-CRUD pages (e.g. referrer → families → people). See `ReferrerFamilyDetail` for the pattern.
- **`useToast()`** — `toast.error()` / `toast.success()` / `toast.info()` for popup notifications.
- **`MutationErrors`** — auto-shows mutation errors as toasts. Use on forms that trigger mutations.
- **`ErrorBox`** — inline form validation only (not for API errors).
- **`formatApiError(error, fallback?)`** in `src/lib/utils.ts` — extracts user-facing strings from Axios errors.

## Routing

- Route paths are centralized in `src/lib/routes.ts`. Always use `ROUTES` constants and `route` helpers — never hardcode path strings.
- Pages are **lazy-loaded** via `React.lazy()` with a `<Suspense>` spinner fallback — always through `lazyPage()` (`src/lib/lazyPage.ts`), which wraps `lazy()` with stale-build chunk recovery. Never use bare `lazy()` for route pages.
- `ProtectedRoute` wraps routes with a `roles` array. Unauthenticated users → `/login`; wrong role → `/dashboard`.
- `PublicRoute` wraps **auth-only** pages (login, registration, password reset). Authenticated users see "Already Logged In" instead of the form.
- **Truly public pages** (Home, privacy, financials, wish list guide, family browse, family wish list, family wish cards, public donor guide) have no wrapper — they render for everyone, authenticated or not.
- Root `/` uses `DashboardRedirect` to send authenticated users to their role-specific dashboard.

## Styling

- Tailwind utility classes only. No CSS modules, styled-components, or arbitrary CSS files.
- Modify `src/index.css` only for global styles, Tailwind `@theme` changes, or app-wide behavior.
- Avoid inline styles except for dynamic values that cannot be expressed with Tailwind.
- Button and CTA labels use sentence case
- Every text-like `<input>` and `<FormField>` must have an `autoComplete` attribute (default `"off"`, semantic values like `"email"` where appropriate). Omit on checkboxes, radios, and other non-text controls.

## Components

- Use **named exports** in `src/components/`.
- Reuse existing components before creating new ones.
- **`HeaderBar` is the app's single header.** Its content is a function of auth state, not of the page: guests get the brochure section nav + "Sign in"; signed-in users get "Sign out" (always, on every page) and the title/logo link to the role's home (`ROLE_HOME` in `src/lib/routes.ts` — keep it in sync with `DashboardRedirect`). Pages pass only `left` (back links), `right` (page actions like print), and `className` — never the title or the auth controls.
- **`SiteFooter` is rendered exactly once per page, by the layout — never inside a page.** Public pages get it from their own wrapper (Home and PublicFamilies render it directly; Privacy, Financials and Wish List Guide via `StaticPage`; FamilyWishList itself; the public donor guide via `HelpPage` with `renderFooter`). Every public wrapper is a `flex min-h-screen flex-col` column and the footer's `mt-auto` sticks it to the bottom of short pages (long pages just flow into it). Every authenticated page gets it from `ProtectedRoute`, which is also the signed-in path back to the brochure (its Home link). Don't add footers inside pages.

## Testing

### Running

Run and capture output:

```bash
cd /dockerx/frontend && npm run test > /tmp/frontend-test-output.txt 2>&1
```

Check the exit code. `tail -1` the file for the summary; on failure, read it for tracebacks.

### What to test where

- **Vitest** — pure utilities, API layer, hooks, context, route guards, and components with non-trivial logic. Tests run in jsdom with no real network.
- **Playwright** (`e2e/`) — full user flows: login, CRUD, role-based access, CSV upload, password reset. Vitest does not replace Playwright.

### Conventions

- **Mock only external boundaries.** Mock Axios/API calls and browser APIs. Do not mock React, React Query, or component internals.
- **Use a real `QueryClient`** (created fresh per test with `retry: false`) when testing hooks or context. Don't mock React Query's hooks.
- **Pass mock API functions as options** to hooks rather than using `vi.mock` on imports — hooks accept API functions as parameters.
- **Use `@testing-library/user-event`** (`user.click()`, `user.type()`) over `fireEvent`.
- **Use `@testing-library/jest-dom`** matchers (`toBeInTheDocument()`, `toHaveValue()`).
- **Use explicit `cleanup()` in `afterEach`** for tests rendering components with `<Navigate>` or dialogs — RTL auto-cleanup doesn't fire reliably in this vitest config.
- **Wrap route components in `<MemoryRouter>`** rather than mocking `useNavigate`.
- **No snapshot testing.** Not useful for this app's component structure.
- **No coverage targets.** Cover logic, not line counts.
- Test setup (`src/test/setup.ts`) polyfills `localStorage` and `globalThis.window` for React 19 scheduler.

## Adding a New CRUD Page

1. Add types to `src/types/` (or extend existing type files)
2. Add API functions to `src/lib/api.ts`
3. Add query keys to `src/lib/queryKeys.ts`
4. Reuse `useCrudManager` (flat lists) or `HierarchicalManage` (parent + children)
5. Reuse existing table/form components from `src/components/`
6. Add route in `src/lib/routes.ts` and the page in `src/App.tsx` via `lazyPage()` (never bare `lazy()` — see Routing)
7. Add Vitest tests for new logic; Playwright tests if user workflow changes

## Linting

**Biome** (`@biomejs/biome`) handles linting and formatting. Config in `biome.json`.

- Double quotes, semicolons, 140 char line width, organize imports
- Run `npm run lint` to check, `npm run lint:fix` to auto-fix
- Biome formatting is authoritative. Do not manually reformat code against Biome's output.

## Definition of Done

Changes should:

- compile (`npm run typecheck`)
- pass lint with no errors or warnings (`npm run lint`)
- pass tests (`npm run test`)
- when `package-lock.json` changes: `npm audit --omit=dev` clean (CI enforces this on every PR)
- follow existing project patterns
- avoid introducing duplicate abstractions
- make sure help pages are still accurate, including checking if screenshots should be updated
