import { expect, test } from "bun:test";
import { rig } from "./dictation-rig.ts";

const MINUTE = 60_000;
const kept = () => rig({ engine: "service", keepsListening: true });

test("a take kept open stops after 5 minutes, and its words wait unsent (#5291)", async () => {
  const { dictation, state, last, pass, held } = kept();
  await dictation.start();
  last().say(["git push", true]);
  pass(5 * MINUTE - 1);
  expect([state().kind, last().stopped]).toEqual(["listening", false]);
  pass(1);
  // Stopped, not aborted: the last words are still owed and still count.
  expect([state().kind, last().stopped, last().aborted]).toEqual(["transcribing", true, false]);
  last().say(["git push origin", true]);
  last().emit("end");
  expect(state()).toEqual({ kind: "ready", transcript: "git push origin", cut: { reason: "limit" } });
  expect(held()).toBe(0);
});

test("a pause of any length inside the 5 minutes ends nothing: there is no silence timer", async () => {
  const { dictation, state, last, pass } = kept();
  await dictation.start();
  last().say(["first", true]);
  pass(4 * MINUTE);
  last().say(["first second", true]);
  expect(state()).toEqual({ kind: "listening", since: 1_000, heard: true, text: "first second" });
});

test("a hidden page stops the take, and its words wait unsent", async () => {
  const { dictation, state, last, hide, held } = kept();
  await dictation.start();
  last().say(["git push", true]);
  hide();
  expect(last().stopped).toBe(true);
  last().emit("end");
  expect(state()).toEqual({ kind: "ready", transcript: "git push", cut: { reason: "hidden" } });
  expect(held()).toBe(0);
});

test.each(["type", "send"] as const)(
  "a page hidden while the last words are owed takes back the order to %s: nothing lands in a terminal nobody sees",
  async (deliver) => {
    const { dictation, state, last, hide } = kept();
    await dictation.start();
    last().say(["git push", true]);
    dictation.stop(deliver);
    hide();
    last().emit("end");
    expect(state()).toEqual({ kind: "ready", transcript: "git push", cut: { reason: "hidden" } });
  },
);

test("the 5 minutes do not take back what the person ordered just before", async () => {
  const { dictation, state, last, pass } = kept();
  await dictation.start();
  last().say(["git push", true]);
  pass(5 * MINUTE - 1_000);
  dictation.stop("send");
  pass(1_000);
  last().emit("end");
  expect(state()).toEqual({ kind: "ready", transcript: "git push", deliver: "send" });
});

test.each(["Done", "5 minutes", "a hidden page"] as const)(
  "last words that never come after %s do not hold the take: what was heard waits after 10 seconds",
  async (end) => {
    const { dictation, state, last, pass, hide, held } = kept();
    await dictation.start();
    last().say(["git push", false]);
    if (end === "Done") dictation.stop("send");
    else if (end === "5 minutes") pass(5 * MINUTE);
    else hide();
    pass(9_999);
    expect(state().kind).toBe("transcribing");
    pass(1);
    const reason = { Done: "network", "5 minutes": "limit", "a hidden page": "hidden" } as const;
    expect(state()).toEqual({ kind: "ready", transcript: "git push", cut: { reason: reason[end] } });
    expect([last().aborted, held()]).toEqual([true, 0]);
  },
);

test("nothing heard by the end says so, as any take without words does", async () => {
  const { dictation, state, last, pass, hide } = kept();
  await dictation.start();
  hide();
  last().emit("end");
  expect(state()).toEqual({ kind: "error", reason: "no-speech" });
  await dictation.start();
  dictation.stop();
  pass(10_000);
  expect(state()).toEqual({ kind: "error", reason: "network" });
});

test("a recognizer that ends one utterance itself gets no limit and does not mind a hidden page (#194 Q5)", async () => {
  const { dictation, state, last, pass, hide, held } = rig({ engine: "service" });
  await dictation.start();
  last().say(["git status", false]);
  expect(held()).toBe(0);
  pass(60 * MINUTE);
  hide();
  expect([state().kind, last().stopped]).toEqual(["listening", false]);
});

test.each(["Cancel", "a failure"] as const)("%s leaves no timer and no watcher behind", async (end) => {
  const { dictation, last, held } = kept();
  await dictation.start();
  expect(held()).toBe(2);
  if (end === "Cancel") dictation.cancel();
  else {
    last().emit("error", { error: "network" });
    last().emit("end");
  }
  expect(held()).toBe(0);
});
