/**
 * The build id injected as __APP_BUILD_ID__ for test runs (see the `define`
 * in vitest.config.ts). Exported so tests assert against the same constant
 * the config injects, instead of duplicating the literal in two places.
 */
export const TEST_BUILD_ID = "test-build-id";
