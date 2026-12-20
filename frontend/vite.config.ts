import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { visualResponse } from "./scripts/visual-fixtures.mjs";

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

export default defineConfig(({ command, mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    ...(command === "serve" && mode === "visual"
      ? [
          {
            name: "local-visual-fixtures",
            configureServer(server: import("vite").ViteDevServer) {
              server.middlewares.use((request, response, next) => {
                if (!request.url?.startsWith("/api/")) return next();
                const data =
                  request.method === "GET"
                    ? visualResponse(request.url)
                    : undefined;
                response.statusCode = data === undefined ? 404 : 200;
                response.setHeader(
                  "Content-Type",
                  "application/json; charset=utf-8",
                );
                response.end(
                  JSON.stringify(data ?? { error: "本地验收接口不存在" }),
                );
              });
            },
          },
        ]
      : []),
  ],
  ...(mode === "visual" ? { cacheDir: "node_modules/.vite-visual" } : {}),
  ...(process.env.LOCAL_API_ORIGIN && mode !== "visual"
    ? {
        server: {
          proxy: {
            "/api": {
              target: process.env.LOCAL_API_ORIGIN,
              changeOrigin: true,
            },
          },
        },
      }
    : {}),
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "lucide-react",
    ],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    manifest: ".vite/manifest.json",
    // The entry is already loaded before its dynamic imports execute.
    // Re-preloading it causes a second transfer in WebKit.
    modulePreload: {
      resolveDependencies: (_filename, deps) =>
        deps.filter((dep) => !/^assets\/site-[\w-]+\.js$/.test(dep)),
    },
    rollupOptions: { output: { entryFileNames: "assets/site-[hash].js" } },
    sourcemap: false,
    target: provisionalBrowserTargets,
    cssTarget: provisionalBrowserTargets,
  },
}));
