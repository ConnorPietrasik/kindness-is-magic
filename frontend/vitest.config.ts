import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { TEST_BUILD_ID } from "./src/test/buildId";

export default defineConfig({
  plugins: [react()],
  // Mirrors the version-manifest plugin in vite.config.mts so
  // __APP_BUILD_ID__ resolves in tests — same constant the tests assert on.
  define: {
    __APP_BUILD_ID__: JSON.stringify(TEST_BUILD_ID),
  },
  test: {
    globals: false,
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
  },
});
