import { expect, test } from "bun:test";
import { tooLargeMessage } from "./read-file.ts";

test("an oversized file names itself, its size and the one preview limit", () => {
  expect(tooLargeMessage("dump.log", 12 * 1024 * 1024)).toBe(
    "dump.log is 12.0 MB, larger than the 8.0 MB preview limit.",
  );
});
