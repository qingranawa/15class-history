import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// Provisional floor derived from Tailwind CSS 4's documented browser baseline.
// This config does not constitute a maintainer-approved support commitment and
// does not polyfill browser APIs; verify the actual minimum releases separately.
const provisionalBrowserTargets = [
  "chrome111",
  "edge111",
  "firefox128",
  "safari16.4",
  "ios16.4",
];

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    manifest: ".vite/manifest.json",
    sourcemap: false,
    target: provisionalBrowserTargets,
    cssTarget: provisionalBrowserTargets,
  },
});
