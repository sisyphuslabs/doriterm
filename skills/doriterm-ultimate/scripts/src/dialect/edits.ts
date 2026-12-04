// `files.edit` of the unified dialect (#24, section 4): each oldText occurs exactly once in the file
// as it was, unless replaceAll is true; all edits apply or none.
import { rawOf } from "../json.ts";
import { checkOptions } from "./refusals.ts";
import type { Fail } from "./kinds.ts";

export type Edit = {
  readonly oldText: string;
  readonly newText: string;
  readonly replaceAll?: boolean;
};

const EDIT_KEYS = ["oldText", "newText", "replaceAll"];

/** The edits as a list, each checked for its keys and types. */
export const editsOf = (fail: Fail, given: Edit | readonly Edit[]): readonly Edit[] => {
  const edits: readonly unknown[] = Array.isArray(given) ? given : [given];
  if (edits.length === 0) {
    throw fail("usage", "no_edits", "files.edit got no edits", "pass { oldText, newText }");
  }
  return edits.map((edit) => {
    checkOptions(fail, "files.edit", edit, EDIT_KEYS);
    const { oldText, newText, replaceAll } = rawOf(edit);
    if (typeof oldText !== "string" || typeof newText !== "string" || oldText === "") {
      throw fail(
        "usage",
        "bad_edit",
        "each edit needs a non-empty oldText and a newText, both strings",
        "pass { oldText, newText } and replaceAll: true to change every match",
      );
    }
    if (replaceAll !== undefined && typeof replaceAll !== "boolean") {
      throw fail("usage", "bad_edit", "replaceAll must be true or false", "pass replaceAll: true");
    }
    return replaceAll === undefined ? { oldText, newText } : { oldText, newText, replaceAll };
  });
};

const where = (text: string, needle: string): readonly number[] => {
  const found: number[] = [];
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
    found.push(at);
  }
  return found;
};

/** `text` with every edit made, found in `text` as it is; throws `usage` and changes nothing else. */
export const applyEdits = (fail: Fail, path: string, text: string, edits: readonly Edit[]) => {
  const spans = edits.flatMap((edit) => {
    const found = where(text, edit.oldText);
    if (found.length === 0) {
      throw fail(
        "usage",
        "edit_failed",
        `${path}: the old text is not in the file`,
        "read it again",
      );
    }
    if (found.length > 1 && edit.replaceAll !== true) {
      throw fail(
        "usage",
        "edit_failed",
        `${path}: the old text is in the file ${found.length} times`,
        "add lines around it so it occurs once, or pass replaceAll: true",
      );
    }
    return found.map((start) => ({ start, end: start + edit.oldText.length, by: edit.newText }));
  });
  const sorted = spans.toSorted((a, b) => a.start - b.start);
  sorted.forEach((span, index) => {
    const next = sorted[index + 1];
    if (next !== undefined && next.start < span.end) {
      throw fail("usage", "edit_failed", `${path}: two edits overlap`, "merge them into one edit");
    }
  });
  let out = "";
  let from = 0;
  for (const span of sorted) {
    out += text.slice(from, span.start) + span.by;
    from = span.end;
  }
  return out + text.slice(from);
};
