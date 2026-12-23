import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";
import { ingestOrigin } from "@doriface/sentry/ingest-origin";

/** The page policy's connect-src in _headers, up to the `;` that ends it. */
const CONNECT_SRC = /^(  Content-Security-Policy: .*connect-src [^;]*)(;)/gm;

/** `headers` with `dsn`'s ingest origin added to the page policy's connect-src; throws unless there is exactly one. */
export function withIngestOrigin(headers: string, dsn: string): string {
  const found = [...headers.matchAll(CONNECT_SRC)].length;
  if (found !== 1)
    throw new Error(`_headers needs exactly one page policy with connect-src to admit Sentry, found ${found}`);
  return headers.replace(CONNECT_SRC, `$1 ${ingestOrigin(dsn)}$2`);
}

/**
 * A build with a Sentry DSN (VITE_SENTRY_DSN, the one the app reports to) admits that DSN's own ingest origin in
 * dist/_headers, after Vite has copied public/ there; a build without one ships public/_headers as written. A policy
 * that cannot take the origin fails the build rather than shipping a page whose crash reports are refused.
 */
export function cspSentryOrigin(env: Readonly<Record<string, string | undefined>>): Plugin {
  let outDir = "";
  return {
    name: "doriface-csp-sentry-origin",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const dsn = env["VITE_SENTRY_DSN"];
      if (dsn === undefined || dsn === "") return;
      const file = join(outDir, "_headers");
      writeFileSync(file, withIngestOrigin(readFileSync(file, "utf8"), dsn));
    },
  };
}
