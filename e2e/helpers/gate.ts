/**
 * Shared gate-failure helper for the mock-dependent e2e specs (zeffy-mock,
 * imap-mock) — kept mock-agnostic so neither mock helper has to reach into
 * the other for it.
 */

/**
 * A gate failure: the reason to skip locally, fatal on CI (`process.env.CI`).
 * The e2e job is part of the CD gate deploy.yml consumes, so a dead or unwired
 * mock must fail the run — skipping would pass CI with the entire surface the
 * mock stands in for unverified, and the likely trigger (a broken mock under
 * e2e/mock/ or an env edit) is exactly what these tests exist to catch.
 * *mockName* names the mock in the CI error.
 */
export function gateFail(reason: string, mockName = "zeffy-mock"): string {
  if (process.env.CI) {
    throw new Error(`${mockName} gate failed in CI (these specs must not skip there): ${reason}`);
  }
  return reason;
}
