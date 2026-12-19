import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The landing itself (plain HTML, CSS and one module), the docs pages (docs/: HTML, docs.css and docs.js, served as
 * folder indexes like /mockup/), the Privacy Policy and Telemetry & Diagnostics Notice (privacy/, telemetry/; docs pages
 * in form, #3467), and mockup/index.html (served at /mockup/), which renders the app's own
 * components with fixture data. The landing embeds the mockup in iframes in its hero, so React and Tailwind stay inside
 * the frames and never style the landing page.
 */
export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        mockup: resolve(import.meta.dirname, "mockup", "index.html"),
        docs: resolve(import.meta.dirname, "docs", "index.html"),
        "docs-mcp": resolve(import.meta.dirname, "docs", "mcp", "index.html"),
        // Written by scripts/skill-site.ts before the build, from skills/doriterm. The dev server never has it, and a
        // missing input makes its dependency scan fail and the mockup iframes reload while they load.
        ...(command === "build" ? { skill: resolve(import.meta.dirname, "skill", "index.html") } : {}),
        privacy: resolve(import.meta.dirname, "privacy", "index.html"),
        telemetry: resolve(import.meta.dirname, "telemetry", "index.html"),
        "hero-a": resolve(import.meta.dirname, "hero-a", "index.html"),
        "hero-b": resolve(import.meta.dirname, "hero-b", "index.html"),
        "hero-c": resolve(import.meta.dirname, "hero-c", "index.html"),
      },
    },
  },
}));
