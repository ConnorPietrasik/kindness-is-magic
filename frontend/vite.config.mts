import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Unique per build. Compiled into the bundle as __APP_BUILD_ID__ and emitted
// as version.json alongside the bundle, so a tab running an older build can
// detect that a new deploy shipped and prompt for a refresh (see
// src/hooks/useVersionCheck.ts).
const buildId = new Date().toISOString();

function versionManifest(): Plugin {
  return {
    name: "version-manifest",
    // No `apply: "build"` restriction on the define: dev also needs
    // __APP_BUILD_ID__ replaced, or the identifier is a ReferenceError at
    // runtime. generateBundle only fires for real builds, so version.json
    // is still a prod-only artifact — in dev the poll hits Vite's SPA HTML
    // fallback, which answers with index.html instead of JSON, and the
    // check silently no-ops.
    config: () => ({
      define: { __APP_BUILD_ID__: JSON.stringify(buildId) },
    }),
    generateBundle() {
      // emitFile lands the manifest in build.outDir whatever it is set to
      // (a hardcoded "dist/..." path would silently drift out of sync).
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: `${JSON.stringify({ buildId })}\n`,
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), versionManifest()],
  server: {
    host: true,
    port: 3000,
    proxy: {
      "/api": {
        target: "http://backend:8000",
        changeOrigin: true,
      },
    },
  },
});
