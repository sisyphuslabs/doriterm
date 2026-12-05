// Files Doriterm left on another machine of the mesh: a doriterm://file/ reference typed into a
// terminal, fetched here machine to machine over hc (sisyphuslabs/doriterm#3224).
import type { Doriterm } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s } from "../vendor/surface/schema.ts";

const REF = s.string({
  description:
    "Text holding a doriterm://file/<machine>/<path>?core=..&size=..&sha256=..&mtime=.. reference, as it was typed into the terminal.",
});

export const filesOps = (dt: Doriterm) => ({
  fetch: op({
    description:
      "Fetch the file a doriterm://file/ reference names onto this machine, checking its size and sha256. Returns { path, bytes, sha256 }; a file the reference already names on this machine is checked and its own path returned.",
    input: s.object({
      ref: REF,
      to: s.optional(
        s.string({
          description: "Where to put it (default: a folder per sha256 under the temp dir).",
        }),
      ),
    }),
    annotations: { idempotent: true, destructive: false },
    run: ({ ref, to }) => dt.files.fetch(ref, to === undefined ? {} : { to }),
  }),
  parse_ref: op({
    description:
      "The doriterm://file/ reference in a text as { machine, path, core, size, sha256, mtime }, or null.",
    input: s.object({ text: REF }),
    annotations: { readOnly: true },
    run: ({ text }) => Promise.resolve(dt.files.parseRef(text)),
  }),
});
