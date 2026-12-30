import { expect, test } from "bun:test";
import { Fake, rig } from "./dictation-rig.ts";

test("Done waits for the last words, then offers Korean and English as one transcript to edit", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  last().emit("speechstart");
  last().say(["마이그레이션 롤백 스크립트부터", false]);
  expect(state()).toEqual({ kind: "listening", since: 1_000, heard: true, text: "마이그레이션 롤백 스크립트부터" });

  dictation.stop();
  expect(last().stopped).toBe(true);
  expect(state()).toEqual({ kind: "transcribing", since: 1_000 });
  last().say(["마이그레이션 롤백 스크립트부터 보여줘.", true], [" Then run the db tests again.", true]);
  last().emit("end");
  expect(state()).toEqual({
    kind: "ready",
    transcript: "마이그레이션 롤백 스크립트부터 보여줘. Then run the db tests again.",
    deliver: "type",
  });
});

test("a session that ends with no words is no speech, and offers nothing", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  dictation.stop();
  last().emit("end");
  expect(state()).toEqual({ kind: "error", reason: "no-speech" });
  expect(dictation.take()).toBeNull();
});

test("an empty last result keeps the words already heard", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  last().say(["테스트입니다", false]);
  last().emit("speechend");
  last().say(["", true]);
  last().emit("end");
  expect(state()).toEqual({ kind: "ready", transcript: "테스트입니다" });
});

test("an empty result while still listening keeps the words on screen (#4704)", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  last().say(["테스트입니다", false]);
  last().say(["", false]);
  expect(state()).toEqual({ kind: "listening", since: 1_000, heard: true, text: "테스트입니다" });
});

test("an empty result with no words before it still ends as no speech", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  last().say(["", true]);
  last().emit("end");
  expect(state()).toEqual({ kind: "error", reason: "no-speech" });
});

const FAILURES = [
  ["not-allowed", false, "permission"],
  ["service-not-allowed", false, "service"],
  ["service-not-allowed", true, "device"],
  ["no-speech", false, "no-speech"],
  ["audio-capture", false, "microphone"],
  ["network", false, "network"],
  ["language-not-supported", false, "language"],
  ["language-not-supported", true, "device"],
  ["phrases-not-supported", false, "service"],
] as const;

for (const [code, local, reason] of FAILURES) {
  test(`a recognizer error ${code}${local ? " on the device" : ""} reads as ${reason}`, async () => {
    const { dictation, state, last } = rig(local ? { engine: "device", local: "available" } : { engine: "service" });
    await dictation.start();
    last().say(["half a sentence", false]);
    last().emit("error", { error: code });
    last().emit("end");
    expect(state()).toEqual({ kind: "error", reason });
  });
}

test("Cancel aborts the recognizer and drops what it heard, even words that arrive after", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  last().say(["rm -rf build", true]);
  dictation.cancel();
  expect(last().aborted).toBe(true);
  expect(state()).toEqual({ kind: "idle" });
  last().say(["rm -rf build", true]);
  last().emit("end");
  expect(state()).toEqual({ kind: "idle" });
  expect(dictation.take()).toBeNull();
});

test("the edited transcript is what gets typed, on one line with no Enter", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  last().say(["echo voice", true]);
  dictation.stop();
  last().emit("end");
  dictation.edit("echo voice-$((40+2))\n");
  expect(state()).toEqual({ kind: "ready", transcript: "echo voice-$((40+2))\n" });
  expect(dictation.take()).toBe("echo voice-$((40+2))");
  expect(state()).toEqual({ kind: "idle" });
});

test("a recognizer that refuses to start reads as the service being off", async () => {
  const { dictation, state, made } = rig({ engine: "service" });
  const original = Fake.prototype.start;
  Fake.prototype.start = () => {
    throw new DOMException("already started", "InvalidStateError");
  };
  try {
    await dictation.start();
  } finally {
    Fake.prototype.start = original;
  }
  expect(made).toHaveLength(1);
  expect(state()).toEqual({ kind: "error", reason: "service" });
});

test("the recognizer's own end of speech ends listening, and the transcript still waits to be edited (#194 Q5)", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  expect(last().continuous).toBe(false);
  last().emit("speechstart");
  last().say(["git status", false]);
  last().emit("speechend");
  expect(state()).toEqual({ kind: "transcribing", since: 1_000 });
  expect(last().stopped).toBe(false);
  last().say(["git status", true]);
  last().emit("end");
  expect(state()).toEqual({ kind: "ready", transcript: "git status" });
  dictation.edit("git status --short");
  expect(dictation.take()).toBe("git status --short");
});

test.each(["type", "send"] as const)(
  "a dictation the person ends to %s says so with its transcript",
  async (deliver) => {
    const { dictation, state, last } = rig({ engine: "service" });
    await dictation.start();
    dictation.stop(deliver);
    expect(last().stopped).toBe(true);
    last().say(["git status", true]);
    last().emit("end");
    expect(state()).toEqual({ kind: "ready", transcript: "git status", deliver });
  },
);

test("Return pressed while the last words are owed changes how they are delivered, without a second stop", async () => {
  const { dictation, state, last } = rig({ engine: "service" });
  await dictation.start();
  dictation.stop();
  let stops = 0;
  last().stop = () => (stops += 1);
  dictation.stop("send");
  last().say(["git status", true]);
  last().emit("end");
  expect(stops).toBe(0);
  expect(state()).toEqual({ kind: "ready", transcript: "git status", deliver: "send" });
});

test("a recognizer that keeps listening is not asked to end at the first pause", async () => {
  const { dictation, last } = rig({ engine: "service", keepsListening: true });
  await dictation.start();
  expect(last().continuous).toBe(true);
});

for (const [code, reason] of [
  ["network", "network"],
  ["not-allowed", "permission"],
  ["busy", "service"],
] as const) {
  test.each(["while listening", "after Done", "after Return to send"] as const)(
    `a take kept open that fails with ${code} %s keeps its words to edit, typing and sending nothing (#5291)`,
    async (when) => {
      const { dictation, state, last } = rig({ engine: "service", keepsListening: true });
      await dictation.start();
      last().say(["git commit -m", true], [" half", false]);
      if (when !== "while listening") dictation.stop(when === "after Done" ? "type" : "send");
      last().emit("error", { error: code });
      last().emit("end");
      expect(state()).toEqual({ kind: "ready", transcript: "git commit -m half", cut: { reason } });
      dictation.edit("git commit");
      expect(state()).toEqual({ kind: "ready", transcript: "git commit", cut: { reason } });
      expect(dictation.take()).toBe("git commit");
    },
  );
}

test("a take kept open that fails before a word is heard shows the error", async () => {
  const { dictation, state, last } = rig({ engine: "service", keepsListening: true });
  await dictation.start();
  last().emit("error", { error: "network" });
  last().emit("end");
  expect(state()).toEqual({ kind: "error", reason: "network" });
});
