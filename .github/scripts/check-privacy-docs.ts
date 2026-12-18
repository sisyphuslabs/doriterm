#!/usr/bin/env bun
/**
 * Keeps the public privacy notices true to the code (#3467). Fails when:
 * - a field of a counted download (apps/get/src/datapoint.ts `DownloadEvent`), a push provider
 *   (apps/push-bridge/src/request.ts `Provider`), or an event, event attribute or resource attribute of the committed
 *   OTLP schema (packages/telemetry-schema/telemetry-schema.json) is missing from docs/telemetry-and-privacy.md, which
 *   names each one in backticks;
 * - a notice page (/privacy/, /telemetry/) is missing its folder index, its Vite input, its sitemap and llms.txt line,
 *   its probe, its staging run_worker_first route, a footer link from any landing or docs page, its canonical and
 *   hreflang links, a contents link with no matching id, or still carries a placeholder.
 *
 * Usage: bun .github/scripts/check-privacy-docs.ts [repo root]
 */
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

export const NOTICE_PAGES = ["privacy", "telemetry"] as const;
const DOC = "docs/telemetry-and-privacy.md";
const ORIGIN = "https://doriterm.com";
const PLACEHOLDER = /\b(?:TODO|TBD|FIXME|lorem ipsum)\b|\{\{|\[(?:placeholder|insert)[^\]]*\]/i;

const read = async (root: string, path: string): Promise<string | undefined> => {
  const file = Bun.file(join(root, path));
  return (await file.exists()) ? file.text() : undefined;
};

/** `readonly name:` members of one exported interface. */
export function interfaceFields(source: string, name: string): readonly string[] {
  const body = new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1] ?? "";
  return [...body.matchAll(/^\s*readonly (\w+)\??:/gm)].map((match) => match[1] ?? "");
}

/** The string literals of one exported union type. */
export function unionMembers(source: string, name: string): readonly string[] {
  const body = new RegExp(`export type ${name} = ([^;]+);`).exec(source)?.[1] ?? "";
  return [...body.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "");
}

interface Schema {
  readonly resource: Record<string, unknown>;
  readonly events: Record<string, Record<string, unknown>>;
}

/** Every name the schema lets leave a device: events, their attributes and the resource attributes. */
export function schemaNames(schema: Schema): readonly string[] {
  const names = new Set(Object.keys(schema.resource));
  for (const [event, attributes] of Object.entries(schema.events)) {
    names.add(event);
    for (const attribute of Object.keys(attributes)) names.add(attribute);
  }
  return [...names];
}

const documented = (doc: string, name: string): boolean => doc.includes(`\`${name}\``);

/** The cap the notice states for counts ("Counts are capped at 1000"). */
export const DOCUMENTED_COUNT_CAP = 1000;

/** Count attributes (`*_count`, `*_max`) whose schema maximum is above the stated cap, so the notice must name them. */
export function countCapExceptions(schema: Schema): readonly string[] {
  const names = new Set<string>();
  for (const attributes of Object.values(schema.events)) {
    for (const [name, spec] of Object.entries(attributes)) {
      const max = (spec as { readonly max?: unknown }).max;
      if (/_(?:count|max)$/.test(name) && typeof max === "number" && max > DOCUMENTED_COUNT_CAP) names.add(name);
    }
  }
  return [...names].toSorted();
}

/** The notice's count-cap sentence: the paragraph that starts with "Counts are capped". */
export function countCapSentence(doc: string): string {
  const start = doc.search(/^Counts are capped/m);
  if (start === -1) return "";
  const end = doc.indexOf("\n\n", start);
  return doc.slice(start, end === -1 ? undefined : end);
}

/** Landing pages that carry the site footer: the home page and every folder index under the docs and notice folders. */
function landingPages(root: string): readonly string[] {
  const landing = join(root, "apps", "landing");
  const pages = ["index.html"];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(join(landing, dir), { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name === "index.html") pages.push(path);
    }
  };
  for (const dir of ["docs", ...NOTICE_PAGES]) {
    if (readdirSync(landing).includes(dir)) walk(dir);
  }
  return pages;
}

/** Problems in one notice page's own HTML: canonical, hreflang, contents anchors, placeholders. */
export function pageProblems(page: string, html: string): readonly string[] {
  const problems: string[] = [];
  const url = `${ORIGIN}/${page}/`;
  if (!html.includes(`<link rel="canonical" href="${url}" />`)) problems.push(`/${page}/: no canonical link to ${url}`);
  if (!html.includes(`<link rel="alternate" hreflang="en" href="${url}" />`)) {
    problems.push(`/${page}/: no hreflang="en" link to ${url}`);
  }
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
  for (const [, anchor] of html.matchAll(/href="#([^"]+)"/g)) {
    if (!ids.has(anchor)) problems.push(`/${page}/: the link #${anchor} has no matching id`);
  }
  const placeholder = PLACEHOLDER.exec(html);
  if (placeholder !== null) problems.push(`/${page}/: placeholder "${placeholder[0]}"`);
  return problems;
}

export async function checkPrivacyDocs(root: string): Promise<readonly string[]> {
  const problems: string[] = [];
  const doc = await read(root, DOC);
  if (doc === undefined) return [`${DOC} is missing`];

  const datapoint = (await read(root, "apps/get/src/datapoint.ts")) ?? "";
  const fields = interfaceFields(datapoint, "DownloadEvent");
  if (fields.length === 0) problems.push("apps/get/src/datapoint.ts: no DownloadEvent fields found");
  for (const field of fields) {
    if (!documented(doc, field)) problems.push(`${DOC}: download field \`${field}\` is not documented`);
  }

  const providers = unionMembers((await read(root, "apps/push-bridge/src/request.ts")) ?? "", "Provider");
  if (providers.length === 0) problems.push("apps/push-bridge/src/request.ts: no Provider members found");
  for (const provider of providers) {
    if (!documented(doc, provider)) problems.push(`${DOC}: push provider \`${provider}\` is not documented`);
  }

  const schema = JSON.parse((await read(root, "packages/telemetry-schema/telemetry-schema.json")) ?? "{}") as Schema;
  for (const name of schemaNames(schema)) {
    if (!documented(doc, name)) problems.push(`${DOC}: telemetry schema name \`${name}\` is not documented`);
  }
  const capSentence = countCapSentence(doc);
  if (!capSentence.includes(`${DOCUMENTED_COUNT_CAP}`)) problems.push(`${DOC}: no "Counts are capped at" sentence`);
  for (const name of countCapExceptions(schema)) {
    if (!documented(capSentence, name)) {
      problems.push(`${DOC}: \`${name}\` allows more than ${DOCUMENTED_COUNT_CAP}; name it in the count-cap sentence`);
    }
  }

  const vite = (await read(root, "apps/landing/vite.config.ts")) ?? "";
  const sitemap = (await read(root, "apps/landing/public/sitemap.xml")) ?? "";
  const llms = (await read(root, "apps/landing/public/llms.txt")) ?? "";
  const probe = (await read(root, ".github/scripts/probe-landing.ts")) ?? "";
  const wrangler = (await read(root, "apps/landing/wrangler.jsonc")) ?? "";
  const footers = await Promise.all(
    landingPages(root).map(async (path) => ({
      path,
      footer: /<footer[\s\S]*?<\/footer>/.exec((await read(root, join("apps/landing", path))) ?? "")?.[0] ?? "",
    })),
  );
  const pages = await Promise.all(
    NOTICE_PAGES.map(async (page) => ({ page, html: await read(root, `apps/landing/${page}/index.html`) })),
  );
  for (const { page, html } of pages) {
    if (html === undefined) {
      problems.push(`apps/landing/${page}/index.html is missing`);
    } else {
      problems.push(...pageProblems(page, html));
    }
    if (!vite.includes(`resolve(import.meta.dirname, "${page}", "index.html")`)) {
      problems.push(`apps/landing/vite.config.ts: no input for ${page}/index.html`);
    }
    if (!sitemap.includes(`<loc>${ORIGIN}/${page}/</loc>`)) problems.push(`sitemap.xml: no /${page}/`);
    if (!llms.includes(`https://terminal.dori.bot/${page}/`)) problems.push(`llms.txt: no /${page}/`);
    if (!probe.includes(`"/${page}/"`)) problems.push(`probe-landing.ts: no probe of /${page}/`);
    if (!wrangler.includes(`"/${page}/*"`)) problems.push(`wrangler.jsonc: staging run_worker_first lacks /${page}/*`);
    for (const { path, footer } of footers) {
      if (!footer.includes(`href="/${page}/"`)) {
        problems.push(
          `${relative(root, join(root, "apps/landing", path)).replaceAll("\\", "/")}: the footer has no link to /${page}/`,
        );
      }
    }
  }
  return problems;
}

if (import.meta.main) {
  const problems = await checkPrivacyDocs(process.argv[2] ?? join(import.meta.dir, "..", ".."));
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  console.log("privacy docs match the code and the landing (0 problems)");
}
