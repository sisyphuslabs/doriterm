import { expect, test } from "bun:test";
import { discardDraftFiles, draftFiles } from "./draft-files.ts";

test("preparation stays local, Send waits for the whole selection with paths quoted once", async () => {
  const draft = draftFiles("one");
  const first = Promise.withResolvers<string>();
  draft.add(new File([], "a"));
  draft.add(new File([], "b"));
  expect(draftFiles("two").read()).toHaveLength(0);
  expect(draftFiles("one").read()).toHaveLength(2);
  const ready = draft.line("read", (file) => (file.name === "a" ? first.promise : Promise.resolve("/b")));
  first.resolve("/a b");
  expect(await ready).toBe("read '/a b' /b");
});

test("a chip removed while a second put is pending cancels both, including the staged copy", async () => {
  const draft = draftFiles("remove");
  const second = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  draft.add(new File([], "a"));
  draft.add(new File([], "b"));
  const pending = draft.line("text", (file, signal) => {
    signals.push(signal);
    if (file.name === "a") return Promise.resolve("/a");
    second.resolve();
    return new Promise(() => {});
  });
  await second.promise;
  const added = draft.read()[1];
  if (!added) throw new Error("missing chip");
  draft.remove(added);
  expect(await pending).toBeNull();
  expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
  expect(await draft.line("text ", async () => "/fresh")).toBe("text /fresh");
});

test("rejects an oversized document immediately and blocks the entire batch until removed", async () => {
  const draft = draftFiles("limit");
  const sent: string[] = [];
  const upload = async (file: File) => {
    sent.push(file.name);
    return "/fits";
  };
  const bytes = new Uint8Array(8 << 20);
  draft.add(new File([bytes], "fits.bin"));
  draft.add(new File([bytes, "!"], "over.bin"));
  const over = draft.read()[1];
  if (!over) throw new Error("missing chip");
  expect(over.error).toContain("8 MB");
  expect(await draft.line("", upload)).toBeNull();
  expect(sent).toEqual([]);
  draft.remove(over);
  expect(await draft.line("", upload)).toBe("/fits");
  expect(sent).toEqual(["fits.bin"]);
});

test("clearing a delivered draft stops the controller without discarding the sent copy", async () => {
  const draft = draftFiles("sent");
  draft.add(new File([], "a"));
  const signals: AbortSignal[] = [];
  expect(
    await draft.line("", async (_, signal) => {
      signals.push(signal);
      return "/a";
    }),
  ).toBe("/a");
  draft.delivered(draft.read());
  expect(signals[0]?.aborted).toBe(true);
  expect(draft.read()).toHaveLength(0);
});

test("disconnect invalidates Send and late progress, reconnect stages only on the current port", async () => {
  const draft = draftFiles("disconnect");
  const begun = Promise.withResolvers<(value: number) => void>();
  const old = Promise.withResolvers<string>();
  draft.add(new File(["doc"], "a"));
  const staleSend = draft.line("old", (_, _signal, progress) => {
    begun.resolve(progress);
    return old.promise;
  });
  const staleProgress = await begun.promise;
  draft.suspend();
  expect(await staleSend).toBeNull();
  draft.resume();
  staleProgress(0.9);
  old.resolve("/stale");
  expect(await draft.line("now", async () => "/new")).toBe("now /new");
  expect(draft.read()[0]?.progress).toBeUndefined();
  draft.suspend();
  expect(draft.read()[0]?.uploading).toBeFalsy();
});

test("failed retries use fresh signals and a double tap cannot stage twice", async () => {
  const draft = draftFiles("flaky");
  const attempts: AbortSignal[] = [];
  const upload = async (_: File, signal: AbortSignal) => {
    attempts.push(signal);
    if (attempts.length < 3) throw new Error("Disconnected");
    return "/success";
  };
  draft.add(new File([], "a"));
  expect(await draft.line("", upload)).toBeNull();
  const [chip] = draft.read();
  if (!chip) throw new Error("missing chip");
  expect(chip.error).toBe("Disconnected");
  draft.retry(chip);
  const retry = draft.line("", upload);
  expect(await draft.line("", upload)).toBeNull();
  expect(await retry).toBeNull();
  expect(attempts.map((signal) => signal.aborted)).toEqual([true, true]);
  draft.retry(chip);
  expect(await draft.line("", upload)).toBe("/success");
  expect(new Set(attempts).size).toBe(3);
  draft.clear();
  expect(attempts[2]?.aborted).toBe(true);
  expect(draft.read()).toHaveLength(0);
});

test("a terminal ending releases its selection, even with the card closed", () => {
  const draft = draftFiles("gone");
  draft.add(new File(["private"], "a"));
  draft.suspend();
  discardDraftFiles("gone");
  expect(draft.read()).toHaveLength(0);
  expect(draftFiles("gone")).not.toBe(draft);
});
