import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import { VitePWA, type ManifestOptions } from "vite-plugin-pwa";
import { BUILTIN_PALETTES, resolveTheme } from "../../packages/ui/src/theme/index.ts";
import { cspSentryOrigin } from "./src/build/csp-sentry-origin.ts";
import { CODE_CHUNKS, isCodeChunk } from "./src/pwa/code-chunks.ts";

/** The theme a fresh install opens in (DEFAULT_APPEARANCE: dark mode, the Nord pick, #3121). */
const launchTheme = resolveTheme(BUILTIN_PALETTES.nord);

/**
 * The version this build is (#1556): DORIFACE_BUILD_VERSION when a build is given one (release.yml's desktop job sets
 * it to the version .github/scripts/release-version.ts resolved, prerelease included), else apps/desktop/package.json's,
 * which every release tag must match. The host picks its HOST_VERSION the same way (apps/host/src/host-types.ts). A
 * deploy names its commit and no version: it is dev after that release, so it says X.Y.Z-dev and not the release (#4697).
 */
const declaredVersion = (
  JSON.parse(readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8")) as { version: string }
).version;
const buildVersion: string =
  process.env["DORIFACE_BUILD_VERSION"] ||
  (process.env["DORIFACE_BUILD_COMMIT"] ? `${declaredVersion}-dev` : declaredVersion);

/**
 * The web app manifest. `version` is not a standard member, so browsers ignore it, but the manifest already ships with
 * every build and is never cached stale (public/_headers), so `curl <origin>/manifest.webmanifest` says which build a
 * host serves without a Worker route.
 */
const manifest: Partial<ManifestOptions> & { readonly version: string } = {
  // `id` pins the installed app to the origin root, so a later start_url change does not register as a second app.
  id: "/",
  name: "Doriterm",
  short_name: "Doriterm",
  lang: "en",
  description: "Your terminals and agents, from any device.",
  display: "standalone",
  start_url: "/",
  scope: "/",
  // The dark default (DEFAULT_APPEARANCE in src/appearance/stored.ts), matching the Night meta a first launch starts
  // with; a person who picks Light keeps it once the app loads (#1403).
  background_color: launchTheme.roles.background,
  theme_color: launchTheme.roles.chrome,
  icons: [
    { src: "icon-192.png", sizes: "192x192", type: "image/png" },
    { src: "icon-512.png", sizes: "512x512", type: "image/png" },
    // A maskable icon at each of the two sizes a launcher asks for, so neither is upscaled into the safe zone.
    { src: "icon-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
    { src: "icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    { src: "icon.svg", sizes: "any", type: "image/svg+xml" },
  ],
  version: buildVersion,
};

/**
 * The browser's title/status bar colour at first launch. A fresh install opens in the dark Nord theme, so the meta the
 * page starts with is Nord's too; applyAppearance() re-points it to whatever theme is in view once the app runs (#1403).
 */
const themeColor = {
  name: "doriface-theme-color",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { name: "theme-color", content: launchTheme.roles.chrome }, injectTo: "head" as const },
  ],
};

/**
 * /build.json names the version, the commit (sha) and the build time (builtAt) of this build: deploy-web.yml's gate reads it to deploy production only
 * forward (.github/scripts/deploy-web-gate.ts), and its readback asserts the sha is the commit just deployed. The sha is
 * DORIFACE_BUILD_COMMIT, which the deploy sets; a build without it names none. It is not precached, so a new commit
 * alone does not change sw.js.
 */
const buildInfo: Plugin = {
  name: "doriface-build-info",
  generateBundle() {
    const sha = process.env["DORIFACE_BUILD_COMMIT"] || null;
    const builtAt = new Date().toISOString();
    this.emitFile({
      type: "asset",
      fileName: "build.json",
      source: `${JSON.stringify({ version: buildVersion, sha, builtAt })}\n`,
    });
  },
};

// Discovery clients read both names. Emit the legacy path from the same document on every platform.
const catalogAlias: Plugin = {
  name: "doriface-catalog-alias",
  generateBundle() {
    this.emitFile({
      type: "asset",
      fileName: ".well-known/ard.json",
      source: readFileSync(new URL("./public/.well-known/ai-catalog.json", import.meta.url)),
    });
  },
};

/**
 * Names index.html's hash in the worker's precache list, so the browser refuses to install a worker with the page of
 * another build. While a deploy reaches the edge, sw.js and index.html can come from two builds, and a worker that
 * kept the mix would serve that page until the next release, after its files are gone (#4995).
 */
let outDir = "";
const readOutDir: Plugin = {
  name: "doriface-out-dir",
  configResolved(config) {
    outDir = resolve(config.root, config.build.outDir);
  },
};
const pinPage = (url: string): { readonly integrity?: string } =>
  url === "index.html"
    ? {
        integrity: `sha384-${createHash("sha384")
          .update(readFileSync(join(outDir, url)))
          .digest("base64")}`,
      }
    : {};

export default defineConfig({
  // Settings > This device > Build names the bundle a Home Screen app runs, the same version and commit as /build.json.
  define: {
    "import.meta.env.VITE_BUILD_VERSION": JSON.stringify(buildVersion),
    "import.meta.env.VITE_BUILD_SHA": JSON.stringify(process.env["DORIFACE_BUILD_COMMIT"] || ""),
  },
  resolve: {
    // The page and its workers must configure Zod before typevault constructs any schemas.
    alias: [{ find: /^zod$/, replacement: fileURLToPath(new URL("./src/vault/jitless.ts", import.meta.url)) }],
  },
  plugins: [
    react(),
    readOutDir,
    themeColor,
    buildInfo,
    catalogAlias,
    cspSentryOrigin(process.env),
    tailwindcss(),
    VitePWA({
      // A new worker waits for Reload to update in Settings (src/sw.ts takes SKIP_WAITING from updateSW).
      registerType: "prompt",
      // Our own worker (src/sw.ts): the same precache as before, plus the push and notification-click handlers.
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      includeAssets: ["icon.svg", "favicon.svg", "favicon-16.png", "favicon-32.png", "apple-touch-icon.png"],
      manifest,
      injectManifest: {
        // Register a classic worker with all imports bundled into sw.js.
        rollupFormat: "iife",
        globPatterns: ["**/*.{js,css,html,svg,png,wasm,woff2}"],
        // Shiki's grammars and themes (hundreds of chunks, one per language) are not precached: sw.ts keeps each the
        // first time a file in that language opens (src/pwa/code-chunks.ts).
        // Fetch the HEIC decoder only after native decoding fails on a selected photo.
        globIgnores: [`**/${CODE_CHUNKS}/**`, "**/assets/heic-to-*.js"],
        // The Nerd Font icons (1.2 MB) are listed but not precached: sw.ts fetches them the first time a page draws one,
        // keeps them, and drops the copies of earlier builds (#967).
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
        manifestTransforms: [
          (entries) => ({ manifest: entries.map((entry) => ({ ...entry, ...pinPage(entry.url) })), warnings: [] }),
        ],
      },
    }),
  ],
  build: {
    target: "es2023",
    // A build whose maps go to Sentry writes them without a sourceMappingURL; .github/scripts/sentry-sourcemaps.ts uploads
    // and deletes them before the build ships (#3469). Every other build writes none.
    sourcemap: process.env["DORITERM_SENTRY_SOURCEMAPS"] === "1" ? "hidden" : false,
    rolldownOptions: {
      output: {
        chunkFileNames: (chunk) => (isCodeChunk(chunk) ? `${CODE_CHUNKS}/[name]-[hash].js` : "assets/[name]-[hash].js"),
      },
    },
  },
});
