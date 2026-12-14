// hc's file.read, file.write and file.edit on real files under a machine's home, with hc's rules:
// lines from `offset` (1-based) for `limit`, parents created on write, and each edit's old text
// found exactly once in the file as it was, all edits or none.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { coreError } from "../../src/errors.ts";
import { count, list, rawOf, text, type Raw } from "../../src/json.ts";

const LINES = /[^\n]*\n|[^\n]+$/g;

export const fileHandlers = (homeOf: (on: string | undefined) => string) => {
  const pathOf = (params: Raw): string => {
    const path = text(params, "path") ?? "";
    return isAbsolute(path) ? path : join(homeOf(text(params, "on")), path);
  };
  const contentOf = (params: Raw): string => {
    const path = pathOf(params);
    if (!existsSync(path)) throw coreError("not_found", `hc file.read: no file ${path}`);
    return readFileSync(path, "utf8");
  };
  return {
    "file.read": (params: Raw) => {
      const lines = contentOf(params).match(LINES) ?? [];
      const first = count(params, "offset") ?? 1;
      const limit = count(params, "limit") ?? lines.length;
      const given = lines.slice(first - 1, first - 1 + limit);
      return { text: given.join(""), first, last: first + given.length - 1, lines: lines.length };
    },
    "file.write": (params: Raw) => {
      const path = pathOf(params);
      const data = Buffer.from(text(params, "data") ?? "", "base64");
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
      return { path, bytes: data.length };
    },
    "file.edit": (params: Raw) => {
      const path = pathOf(params);
      const before = contentOf(params);
      let after = before;
      for (const edit of list(params, "edits").map(rawOf)) {
        const old = text(edit, "old") ?? "";
        if (old === "")
          throw coreError("invalid_params", "hc file.edit: the old text: old is empty");
        const times = before.split(old).length - 1;
        if (times !== 1) {
          throw coreError(
            "edit_failed",
            times === 0
              ? "hc file.edit: the old text is not in the file"
              : `hc file.edit: the old text is in the file ${times} times`,
          );
        }
        after = after.replace(old, () => text(edit, "new") ?? "");
      }
      writeFileSync(path, after);
      return { path, bytes: Buffer.byteLength(after) };
    },
  };
};
