# doriterm.com

**Your devices. One terminal.** Every machine you own, linked through an end-to-end encrypted mesh.

The landing page for doriterm.com. The app itself is `apps/web`, served at app.doriterm.com.

```sh
bun run --cwd apps/landing dev       # Vite dev server
bun run --cwd apps/landing build     # dist/: static files for any host, _headers included
bun run --cwd apps/landing preview   # serve dist/
```

- `index.html`, `styles.css`, `main.js`: the page. Plain HTML and CSS, one small module for the theme switch, the scene animations and the mockup frames.
- `docs/index.html`, `docs/mcp/index.html` (served at `/docs/` and `/docs/mcp/`; the old `/ko/docs/` URLs redirect there, `public/_redirects`), `docs.css`, `docs.js`: the docs pages, written as HTML. `theme.js` (the theme switch) and `copy.js` (a code block's Copy button) are shared by `main.js` and `docs.js`.
- `privacy/index.html`, `telemetry/index.html` (served at `/privacy/` and `/telemetry/`): the Privacy Policy and the Telemetry & Diagnostics Notice, linked from every footer and from the app's consent dialog; `docs/telemetry-and-privacy.md` is their source and `.github/scripts/check-privacy-docs.ts` keeps them in step with the code.
- `mockup/index.html` (served at `/mockup/`), `src/mockup/`: the app's own components from `@doriface/ui` with sample data, shown on the page in lazy iframes.
- `public/`: files served at fixed paths (`_headers`, `og.png`, `robots.txt`, `sitemap.xml`, icons, the pre-paint `theme-init.js`, and `fonts/`, the Timeless Free Font License for Timeless Sans and Serif and the OFL for JetBrains Mono, which ship as `dist/fonts/`; the font files themselves are hashed into `dist/assets/`).

The design system, the product rulings the copy follows, and the source line behind every claim on the page are in [docs/design/landing/DESIGN-LANDING.md](../../docs/design/landing/DESIGN-LANDING.md). Deploying `dist/` to doriterm.com belongs to the hosting work in #668.
