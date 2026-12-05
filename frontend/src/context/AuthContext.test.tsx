import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { AxiosResponse } from "axios";
import { MemoryRouter, useLocation } from "react-router-dom";
import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUTES } from "../lib/routes";
import type { User } from "../types";

// ---------------------------------------------------------------------------
// Mock the API layer *before* importing AuthContext
// ---------------------------------------------------------------------------
let mockFetchCurrentUser: Mock<() => Promise<User | null>>;
let mockLoginRequest: Mock<(email: string, password: string) => Promise<AxiosResponse<{ user: User }>>>;
let mockLogoutRequest: Mock<() => Promise<void>>;

vi.mock("../lib/api", () => ({
  fetchCurrentUser: vi.fn(),
  loginRequest: vi.fn(),
  logoutRequest: vi.fn(),
  _registerSetAuthQueryData: vi.fn(),
  setAuthQueryData: vi.fn(),
}));

import * as api from "../lib/api";
import { AuthProvider, useAuth } from "./AuthContext";

// Capture the mocked functions
mockFetchCurrentUser = api.fetchCurrentUser as Mock<() => Promise<User | null>>;
mockLoginRequest = api.loginRequest as Mock<(email: string, password: string) => Promise<AxiosResponse<{ user: User }>>>;
mockLogoutRequest = api.logoutRequest as Mock<() => Promise<void>>;

const AUTH_KEY = ["auth"] as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
let queryClient: QueryClient;

// Module-level because biome's noComponentHookFactories forbids defining
// components inside functions. Safe against stale clients only because the
// afterEach cleanup() below unmounts every tree before the next wrap() runs;
// without it, a lingering re-render could see a newer test's client here.
function Wrapper({ children }: { children: React.ReactNode }) {
  // wrap() assigns queryClient; fail loudly if a test renders without it.
  if (!queryClient) throw new Error("wrap() must be called before rendering");
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <AuthProvider>{children}</AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function wrap() {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return Wrapper;
}

interface MakeUserOptions {
  id?: number;
  email?: string;
  role?: "admin" | "referrer" | "family" | "purchaser";
  referrer_id?: number | null;
  family_id?: number | null;
  created_at?: string;
}

function makeUser({
  id = 1,
  email = "test@example.com",
  role = "admin",
  referrer_id = null,
  family_id = null,
  created_at = "2024-01-01T00:00:00",
}: MakeUserOptions = {}): User {
  return { id, email, role, display_name: email.split("@")[0] ?? "test", referrer_id, family_id, created_at };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("AuthContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (queryClient) queryClient.clear();
  });

  // Some tests navigate via <Navigate> on failed refresh; RTL auto-cleanup is
  // unreliable in this vitest config, so unmount explicitly.
  afterEach(() => {
    cleanup();
  });

  /* ── Initial state ──────────────────────────────────────── */

  it("starts with isLoading true and user undefined before fetch", () => {
    mockFetchCurrentUser.mockResolvedValueOnce(null);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    expect(result.current.isLoading).toBe(true);
    // React Query returns undefined for data before the first fetch completes
    expect(result.current.user).toBeUndefined();
  });

  it("resolves to user null when fetchCurrentUser returns null", async () => {
    mockFetchCurrentUser.mockResolvedValueOnce(null);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.user).toBeNull();
  });

  it("resolves to user null on 401 (fetchCurrentUser returns null)", async () => {
    // fetchCurrentUser now catches 401 and returns null instead of throwing
    mockFetchCurrentUser.mockResolvedValueOnce(null);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.user).toBeNull();
  });

  /* ── Successful session fetch ───────────────────────────── */

  it("populates user after successful fetchCurrentUser", async () => {
    const user = makeUser({ role: "admin" });
    mockFetchCurrentUser.mockResolvedValueOnce(user);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
      expect(result.current.user).toEqual(user);
    });
  });

  /* ── Role booleans ──────────────────────────────────────── */

  it("sets isAdmin true when role is admin", async () => {
    mockFetchCurrentUser.mockResolvedValueOnce(makeUser({ role: "admin" }));

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isAdmin).toBe(true);
      expect(result.current.isReferrer).toBe(false);
      expect(result.current.isFamily).toBe(false);
    });
  });

  it("sets isReferrer true when role is referrer", async () => {
    mockFetchCurrentUser.mockResolvedValueOnce(makeUser({ role: "referrer" }));

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isAdmin).toBe(false);
      expect(result.current.isReferrer).toBe(true);
      expect(result.current.isFamily).toBe(false);
    });
  });

  it("sets isFamily true when role is family", async () => {
    mockFetchCurrentUser.mockResolvedValueOnce(makeUser({ role: "family" }));

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isAdmin).toBe(false);
      expect(result.current.isReferrer).toBe(false);
      expect(result.current.isFamily).toBe(true);
    });
  });

  it("all role booleans are false when user is null", async () => {
    mockFetchCurrentUser.mockResolvedValueOnce(null);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.isAdmin).toBe(false);
    expect(result.current.isReferrer).toBe(false);
    expect(result.current.isFamily).toBe(false);
  });

  /* ── login ──────────────────────────────────────────────── */

  it("login calls loginRequest and sets user in query cache", async () => {
    mockFetchCurrentUser.mockResolvedValueOnce(null); // initial check

    const loginUser = makeUser({ role: "admin" });
    mockLoginRequest.mockResolvedValueOnce({ data: { user: loginUser } } as never);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    // Wait for initial fetch to settle
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      await result.current.login("admin@example.com", "password");
    });

    expect(mockLoginRequest).toHaveBeenCalledWith("admin@example.com", "password");
    // setQueryData is sync but re-render may be batched — verify cache directly
    expect(queryClient?.getQueryData(AUTH_KEY)).toEqual(loginUser);
    // Also verify the component re-renders with the new user
    await waitFor(() => {
      expect(result.current.user).toEqual(loginUser);
    });
    expect(result.current.isAdmin).toBe(true);
  });

  it("login returns the user object", async () => {
    mockFetchCurrentUser.mockResolvedValueOnce(null);

    const loginUser = makeUser({ role: "referrer" });
    mockLoginRequest.mockResolvedValueOnce({ data: { user: loginUser } } as never);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    let returnedUser: User | undefined;
    await act(async () => {
      returnedUser = await result.current.login("ref@example.com", "pass");
    });

    expect(returnedUser).toEqual(loginUser);
  });

  /* ── logout ─────────────────────────────────────────────── */

  it("logout calls logoutRequest and clears user", async () => {
    const user = makeUser({ role: "admin" });
    mockFetchCurrentUser.mockResolvedValueOnce(user);
    mockLogoutRequest.mockResolvedValueOnce(undefined);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.user).toEqual(user);
    });

    await act(async () => {
      await result.current.logout();
    });

    expect(mockLogoutRequest).toHaveBeenCalled();
    // Verify cache was cleared
    expect(queryClient?.getQueryData(AUTH_KEY)).toBeNull();
    // Verify component re-renders with null user
    await waitFor(() => {
      expect(result.current.user).toBeNull();
    });
    expect(result.current.isAdmin).toBe(false);
  });

  it("logout clears user even if logoutRequest fails", async () => {
    const user = makeUser({ role: "admin" });
    mockFetchCurrentUser.mockResolvedValueOnce(user);
    mockLogoutRequest.mockRejectedValueOnce(new Error("Network error"));

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.user).toEqual(user);
    });

    await act(async () => {
      await result.current.logout();
    });

    // User should still be cleared despite the error (best-effort logout)
    expect(queryClient?.getQueryData(AUTH_KEY)).toBeNull();
    await waitFor(() => {
      expect(result.current.user).toBeNull();
    });
  });

  /* ── checkAuth ──────────────────────────────────────────── */

  it("checkAuth invalidates the auth query triggering a refetch", async () => {
    mockFetchCurrentUser.mockResolvedValueOnce(null);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    // Mock the next fetchCurrentUser call (triggered by invalidation refetch)
    const newUser = makeUser({ role: "family" });
    mockFetchCurrentUser.mockResolvedValueOnce(newUser);

    await act(async () => {
      result.current.checkAuth();
      // Allow the refetch to fire
      await Promise.resolve();
    });

    // fetchCurrentUser called twice: initial mount + invalidation refetch
    expect(mockFetchCurrentUser.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("checkAuth on 401 retains previous user data (React Query keeps stale data on error)", async () => {
    const user = makeUser({ role: "admin" });
    mockFetchCurrentUser.mockResolvedValueOnce(user);

    const { result } = renderHook(() => useAuth(), { wrapper: wrap() });

    await waitFor(() => {
      expect(result.current.user).toEqual(user);
    });

    // Simulate session expiring — next fetch returns 401
    const error = Object.assign(new Error("Unauthorized"), {
      response: { status: 401, data: { detail: "Token expired" } },
    });
    mockFetchCurrentUser.mockRejectedValueOnce(error);

    await act(async () => {
      result.current.checkAuth();
      await Promise.resolve();
    });

    // React Query with retry:false keeps previous data on error,
    // so user retains the old value. The query status becomes 'error'.
    // This is expected — the interceptor layer handles actual 401 flows.
    expect(result.current.user).toEqual(user);
    // Verify the refetch was attempted (at least 2: mount + checkAuth invalidation)
    expect(mockFetchCurrentUser.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  /* ── onFailedRefresh ──────────────────────────────────── */

  it("clears the cached user and navigates to /login when onFailedRefresh fires", async () => {
    const user = makeUser({ role: "admin" });
    mockFetchCurrentUser.mockResolvedValueOnce(user);

    const { result } = renderHook(() => ({ auth: useAuth(), location: useLocation() }), {
      wrapper: wrap(),
    });

    await waitFor(() => {
      expect(result.current.auth.user).toEqual(user);
    });

    // Simulate the Axios interceptor's failed silent refresh
    act(() => {
      window.dispatchEvent(new CustomEvent("onFailedRefresh"));
    });

    // The handler clears the cache and navigates synchronously
    expect(queryClient.getQueryData(AUTH_KEY)).toBeNull();
    expect(result.current.location.pathname).toBe(ROUTES.LOGIN);
    // …and the re-render follows with a logged-out user
    await waitFor(() => {
      expect(result.current.auth.user).toBeNull();
    });
    expect(result.current.auth.isAdmin).toBe(false);
  });
});
