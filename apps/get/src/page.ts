/** The download page `/` answers a browser with: every `/dl/` link, the visitor's platform first. */

interface Link {
  readonly key: string;
  readonly label: string;
}

interface Section {
  readonly id: "mac" | "win" | "linux";
  readonly title: string;
  readonly links: readonly Link[];
}

const SECTIONS: readonly Section[] = [
  {
    id: "mac",
    title: "macOS",
    links: [
      { key: "mac-arm64.dmg", label: "Apple silicon (.dmg)" },
      { key: "mac-x64.dmg", label: "Intel (.dmg)" },
      { key: "mac-arm64.zip", label: "Apple silicon (.zip)" },
      { key: "mac-x64.zip", label: "Intel (.zip)" },
    ],
  },
  {
    // Both builds, named by CPU: a user agent does not say which one this PC needs (#1298).
    id: "win",
    title: "Windows",
    links: [
      { key: "win-x64.exe", label: "x64 (Intel or AMD)" },
      { key: "win-arm64.exe", label: "ARM64 (Snapdragon)" },
    ],
  },
  {
    id: "linux",
    title: "Linux",
    links: [
      { key: "linux-x64.AppImage", label: "x64 AppImage" },
      { key: "linux-arm64.AppImage", label: "ARM64 AppImage" },
      { key: "linux-x64.deb", label: "x64 .deb" },
      { key: "linux-arm64.deb", label: "ARM64 .deb" },
    ],
  },
];

const DOCS_URL = "https://doriterm.com/docs/";

const escapeHtml = (value: string): string =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** The platform a browser's user agent names, read for the page's order only and never kept. */
export function platformOf(userAgent: string): Section["id"] | null {
  if (/iPhone|iPad|iPod|Android/.test(userAgent)) return null;
  if (/Windows/.test(userAgent)) return "win";
  if (/Macintosh|Mac OS X/.test(userAgent)) return "mac";
  if (/Linux|X11/.test(userAgent)) return "linux";
  return null;
}

/**
 * One filled button for the visitor's system, on its first build. A user agent never names the CPU, so the button says
 * which file it is and the system's other builds sit right under it.
 */
function primary(section: Section | undefined): string {
  const first = section?.links[0];
  if (section === undefined || first === undefined) return "";
  return `<p class="primary"><a class="btn" href="/dl/${first.key}">Download for ${section.title}</a><span class="note">${escapeHtml(first.label)}. Other builds are listed below.</span></p>`;
}

const STYLE = `
:root{color-scheme:light dark;--font-sans:"Timeless Sans",ui-sans-serif,system-ui,sans-serif;--font-term:"JetBrains Mono",ui-monospace,"SF Mono","Cascadia Mono",Menlo,Consolas,monospace;--text-h2:1.25rem;--text-sm:.875rem;--text-xs:.75rem;--space-2:8px;--space-3:12px;--space-4:16px;--space-5:24px;--space-6:32px;--space-7:48px;--radius-xs:4px;--radius-md:8px;
--radius-sm:6px;
--bg:#0f0e0d;--surface:#191816;--line:rgb(238 238 239 / .09);--line-strong:rgb(238 238 239 / .16);--ink:#eeeeef;--ink-2:#a8a49b;--accent:#9fb4e6;--accent-wash:rgb(159 180 230 / .12);--primary:#eeeeef;--primary-ink:#0f0e0d}
@media (prefers-color-scheme:light){:root{--bg:#fbfaf7;--surface:#fff;--line:rgb(27 27 30 / .09);--line-strong:rgb(27 27 30 / .16);--ink:#1b1b1e;--ink-2:#5c5850;--accent:#2f5fc4;--accent-wash:rgb(47 95 196 / .09);--primary:#1b1b1e;--primary-ink:#fbfaf7}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 var(--font-sans);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
main{max-width:44rem;margin:0 auto;padding:var(--space-7) clamp(20px,4vw,40px)}
::selection{background:var(--accent-wash);color:var(--ink)}
a{color:inherit;text-underline-offset:3px;text-decoration-color:var(--line-strong);transition:text-decoration-color .22s cubic-bezier(.2,0,0,1)}
a:hover{text-decoration-color:currentColor}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px;border-radius:var(--radius-sm)}
h1{margin:0 0 var(--space-6);font-size:clamp(2rem,1.4rem + 2.4vw,2.75rem);font-weight:560;line-height:1.08;letter-spacing:-.03em}
h2{margin:0 0 var(--space-3);font-size:var(--text-h2);font-weight:560;letter-spacing:-.01em}
section{padding:var(--space-5) 0;border-top:1px solid var(--line)}
ul{margin:0;padding:0;list-style:none;display:grid;gap:var(--space-2)}
li a{display:inline-block;padding:var(--space-2) 0}
.primary{display:flex;flex-wrap:wrap;align-items:center;gap:var(--space-3) var(--space-4);margin:0 0 var(--space-5)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 22px;border:1px solid transparent;border-radius:var(--radius-xs);background:var(--primary);color:var(--primary-ink);font-size:.9375rem;font-weight:500;text-decoration:none;white-space:nowrap;transition:transform .12s cubic-bezier(.2,0,0,1),background-color .22s cubic-bezier(.2,0,0,1)}
.btn:hover{background:color-mix(in srgb,var(--primary) 88%,var(--accent))}
.btn:active{transform:scale(.97)}
.note{color:var(--ink-2);font-size:var(--text-sm)}
.next{margin:0 0 var(--space-6);color:var(--ink-2)}
.next code{white-space:nowrap}
code{font-family:var(--font-sans);font-weight:560;font-variant-numeric:tabular-nums;color:var(--ink)}
pre code{font-family:var(--font-term);font-weight:inherit}
pre{margin:0;padding:var(--space-4);overflow-x:auto;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-md)}
`;

export function downloadPage(origin: string, version: string | null, userAgent: string): string {
  const first = platformOf(userAgent);
  const sections = SECTIONS.toSorted((a, b) => Number(b.id === first) - Number(a.id === first));
  const list = sections
    .map(
      (section) =>
        `<section><h2>${section.title}</h2><ul>${section.links
          .map((link) => `<li><a href="/dl/${link.key}">${escapeHtml(link.label)}</a></li>`)
          .join("")}</ul></section>`,
    )
    .join("");
  const title = version === null ? "Download Doriterm" : `Download Doriterm ${escapeHtml(version)}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<h1>${title}</h1>
${primary(SECTIONS.find((section) => section.id === first))}
<p class="next">After installing, pair a phone with <code>doriface-host pair</code>. <a href="${DOCS_URL}">Read the docs</a></p>
${list}
<section><h2>The host, on Linux or macOS</h2><pre><code>curl -fsSL ${escapeHtml(origin)} | sh</code></pre></section>
<section><h2>Other files</h2><ul>
<li><a href="/dl/web.zip">The web app (.zip)</a></li>
<li><a href="/dl/SHA256SUMS.txt">SHA256SUMS.txt</a></li>
<li><a href="https://github.com/sisyphuslabs/doriterm/releases">Every release on GitHub</a></li>
</ul></section>
</main>
</body>
</html>
`;
}
