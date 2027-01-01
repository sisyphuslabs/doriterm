import { expect, test } from "bun:test";
import { draftFiles } from "./draft-files.ts";

test("Send waits for the whole selection in order, with paths quoted once", async () => {
  const draft = draftFiles("one");
  const first = Promise.withResolvers<string>();
  const second = Promise.withResolvers<string>();
  draft.add(new File([], "a"), () => first.promise);
  draft.add(new File([], "b"), () => second.promise);
  expect(draftFiles("two").read()).toHaveLength(0);
  expect(draftFiles("one").read()).toHaveLength(2);
  const ready = draft.line("read");
  second.resolve("/b");
  first.resolve("/a b");
  expect(await ready).toBe("read '/a b' /b");
});

test("a failed chip blocks Send and can be retried or removed while pending", async () => {
  const draft = draftFiles("retry");
  draft.add(new File([], "a"), () => Promise.reject(new Error("Too large")));
  expect(await draft.line("text")).toBeNull();
  const [chip] = draft.read();
  if (!chip) throw new Error("Missing failed chip");
  expect(chip.error).toBe("Too large");
  draft.retry(chip, () => Promise.resolve("/ok"));
  expect(await draft.line("")).toBe("/ok");
  draft.add(new File([], "b"), () => Promise.resolve("/late"));
  const pending = draft.line("wait");
  const added = draft.read()[1];
  if (!added) throw new Error("Missing second chip");
  draft.remove(added);
  expect(await pending).toBeNull();
  expect(await draft.line("text ")).toBe("text /ok");
});
