// The app shows no space of a machine whose layout holds one id, name or folder that is not text
// (#5378), so a change that would write one is refused before anything is sent.
import { assertNever, DoritermError } from "./errors.ts";
import type { Raw } from "./json.ts";
import type { Op } from "./ops.ts";

const written = (op: Op): readonly [what: string, fields: Raw] | undefined => {
  switch (op.kind) {
    case "space.add":
      return ["space", op.space];
    case "tab.add":
      return ["tab", op.tab];
    case "space.rename":
      return ["space", { name: op.to }];
    case "tab.rename":
      return ["tab", { name: op.to }];
    case "tab.move":
    case "tab.root":
    case "tab.remove":
    case "space.move":
    case "space.remove":
      return undefined;
    default:
      return assertNever(op);
  }
};

export const needText = (op: Op): void => {
  const [what, fields] = written(op) ?? ["", {}];
  for (const key of ["id", "name", "folder"]) {
    if (key in fields && typeof fields[key] !== "string") {
      throw new DoritermError(
        "usage",
        `the ${key} of a ${what} must be text, got ${JSON.stringify(fields[key])}`,
        "pass the text itself, and the options after it as their own object",
      );
    }
  }
};
