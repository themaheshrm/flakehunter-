/// <reference types="vitest/config" />
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/** App routes that used to live at the site root; old links redirect to /app. */
const LEGACY_ROUTES = /^\/(repositories|tests|agents|fixes|pull-requests|receipts|executions|analytics|settings|docs|status)(\/|$)/;

/**
 * Two pages, one server:
 *   /        landing page (static site/index.html, untouched by the bundler)
 *   /app/*   the React app (SPA, fallback to app/index.html)
 */
function landingAndApp(): Plugin {
  return {
    name: "flakehunter-landing-and-app",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const [path, query = ""] = (req.url ?? "/").split("?");
        if (path === "/" || path === "/index.html") req.url = "/site/index.html";
        else if (path === "/data.json") req.url = "/site/data.json";
        else if (path === "/app") { res.statusCode = 301; res.setHeader("Location", "/app/"); return res.end(); }
        else if (path.startsWith("/app/") && !/\.[a-z0-9]+$/i.test(path)) req.url = "/app/index.html" + (query ? "?" + query : "");
        else if (LEGACY_ROUTES.test(path)) { res.statusCode = 302; res.setHeader("Location", "/app" + req.url); return res.end(); }
        next();
      });
    },
    configurePreviewServer(server) {
      // Built output: dist/index.html is the landing page already; only the app needs a fallback.
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "/").split("?")[0];
        if (path === "/app") { res.statusCode = 301; res.setHeader("Location", "/app/"); return res.end(); }
        if (path.startsWith("/app/") && !/\.[a-z0-9]+$/i.test(path)) req.url = "/app/index.html";
        else if (LEGACY_ROUTES.test(path)) { res.statusCode = 302; res.setHeader("Location", "/app" + req.url); return res.end(); }
        next();
      });
    },
    closeBundle() {
      // The landing page is one self-contained file: ship it as-is at the root.
      mkdirSync(r("./dist"), { recursive: true });
      copyFileSync(r("./site/index.html"), r("./dist/index.html"));
      copyFileSync(r("./site/data.json"), r("./dist/data.json"));
    },
  };
}

export default defineConfig({
  appType: "mpa",
  plugins: [react(), tailwindcss(), landingAndApp()],
  resolve: {
    alias: { "@": r("./src") },
  },
  build: {
    rollupOptions: { input: { app: r("./app/index.html") } },
  },
  server: {
    port: 5173,
    // Forward /api to the FastAPI backend when it is running locally.
    proxy: { "/api": { target: "http://127.0.0.1:8000", changeOrigin: true } },
  },
  test: { environment: "node", include: ["src/**/*.test.ts", "src/**/*.test.tsx"] },
});
