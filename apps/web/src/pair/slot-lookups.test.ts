import { expect, test } from "bun:test";
import { typedSlot } from "./code.ts";
import type { PairingParse } from "./fragment.ts";
import type { SlotAnswer } from "./lookup.ts";
import { SlotLookups } from "./slot-lookups.ts";

const FOUND: SlotAnswer = {
  ok: true,
  record: { hostId: "h", noiseStaticPub: new Uint8Array(32), signPub: new Uint8Array(32) },
};
const REFUSAL = "No host is pairing with this code. It may have expired.";
const REFUSED: SlotAnswer = { ok: false, refused: true, reason: REFUSAL };
/** What Pair shows for a refusal. */
const REFUSED_OFFER: PairingParse = { ok: false, reason: REFUSAL };
const UNREACHABLE: SlotAnswer = { ok: false, reason: "The relay cannot be reached. Check the network and try again." };
const SERVER_ERROR: SlotAnswer = { ok: false, reason: "The relay answered 503. Try a new code." };

/** A relay that records each slot it is asked for and gives `answers` in turn, the last one from then on. */
function relay(...script: SlotAnswer[]) {
  return relayFor("", ...script);
}

/** `relay`, for a page served from `webHost`, the host its own pairing links name. */
function relayFor(webHost: string, ...script: SlotAnswer[]) {
  const replies = script.length === 0 ? [REFUSED] : script;
  const asked: string[] = [];
  const answers: Promise<SlotAnswer>[] = [];
  const lookup = (slot: string): Promise<SlotAnswer> => {
    asked.push(slot);
    const answered = Promise.resolve(replies[Math.min(asked.length, replies.length) - 1] ?? REFUSED);
    answers.push(answered);
    return answered;
  };
  return { asked, answers, lookups: new SlotLookups("wss://relay.example", lookup, webHost) };
}

/** Types `code` into the field one character at a time, as the pair step reports each change. */
function typeEach(lookups: SlotLookups, code: string): void {
  for (let end = 1; end <= code.length; end++) lookups.typed(code.slice(0, end));
}

test("the slot is looked up once its third character is typed, and Pair asks the relay nothing more", async () => {
  const { asked, lookups } = relay(FOUND);
  lookups.typed("AB");
  expect(asked).toEqual([]);
  typeEach(lookups, "AB3K 9XQZ");
  expect(asked).toEqual(["AB3"]);
  await lookups.offer("AB3K9XQZ");
  expect(asked).toEqual(["AB3"]);
});

test("editing inside the slot asks each slot once and never asks for a shifted one, so typing alone cannot spend the budget", () => {
  const { asked, lookups } = relay();
  typeEach(lookups, "AB3K");
  for (const text of ["A3K", "AB3K", "A3K", "AB3K", "AB3K9XQZ"]) lookups.typed(text);
  expect(asked).toEqual(["AB3"]);
});

test("a new slot typed from scratch is asked for, and the earlier slot's answer is kept for Pair", async () => {
  const { asked, lookups } = relay(FOUND);
  typeEach(lookups, "AB3");
  lookups.typed("");
  typeEach(lookups, "XY7");
  expect(asked).toEqual(["AB3", "XY7"]);
  await lookups.offer("AB3K9XQZ");
  expect(asked).toEqual(["AB3", "XY7"]);
});

test("a link typed by hand asks for no slot, though its first letters read as code characters (#1281)", () => {
  for (const link of ["https://web.example/pair#x", "http://web.example/pair#x", "HTTPS://WEB.EXAMPLE/PAIR#X"]) {
    const { asked, lookups } = relay();
    // The pair step stops reporting the text once it holds a `#`.
    typeEach(lookups, link.slice(0, link.indexOf("#")));
    expect(asked).toEqual([]);
  }
});

test("a link typed by hand without its scheme asks for no slot, though its host starts like a code (#1817)", () => {
  for (const link of ["web.example/pair#x", "WEB.EXAMPLE/PAIR#X", " web.example/pair#x"]) {
    const { asked, lookups } = relayFor("web.example");
    typeEach(lookups, link.slice(0, link.indexOf("#")));
    expect(asked).toEqual([]);
  }
});

test("a desktop pairing link typed by hand asks for no slot, though `dor` reads as code characters (#1817)", () => {
  const { asked, lookups } = relay();
  typeEach(lookups, "doriface://pair");
  expect(asked).toEqual([]);
});

test("a code that starts like this app's host is asked for once it can no longer be the host (#1817)", () => {
  for (const [code, slot] of [
    ["WEBK 9XQZ", "WEB"],
    ["WEB4 9XQZ", "WEB"],
    ["WE7K 9XQZ", "WE7"],
  ] as const) {
    const { asked, lookups } = relayFor("web.example");
    typeEach(lookups, code);
    expect(asked).toEqual([slot]);
  }
});

test("a code that starts like a link is asked for once it can no longer be one", () => {
  for (const [code, slot] of [
    ["HTT4 9XQZ", "HTT"],
    ["HTTPX9QZ", "HTT"],
    ["HTTPS9QZ", "HTT"],
    ["H7TP 9XQZ", "H7T"],
  ] as const) {
    const { asked, lookups } = relay();
    typeEach(lookups, code);
    expect(asked).toEqual([slot]);
  }
});

test("a slot the relay refused while typing is not asked again by the first Pair, and a second Pair asks", async () => {
  const { asked, answers, lookups } = relay();
  typeEach(lookups, "AB3K9XQZ");
  await Promise.all(answers);
  expect(await lookups.offer("AB3K9XQZ")).toEqual(REFUSED_OFFER);
  expect(asked).toEqual(["AB3"]);
  expect(await lookups.offer("AB3K9XQZ")).toEqual(REFUSED_OFFER);
  expect(asked).toEqual(["AB3", "AB3"]);
});

test("a network failure while typing is asked again by the first Pair once the network is back (#1795)", async () => {
  const { asked, answers, lookups } = relay(UNREACHABLE, FOUND);
  typeEach(lookups, "AB3K9XQZ");
  await Promise.all(answers);
  const offered = await lookups.offer("AB3K9XQZ");
  expect(asked).toEqual(["AB3", "AB3"]);
  // Pair gets the relay's new answer (the stub's unsigned record), not the failure seen while typing.
  expect(offered).not.toEqual(UNREACHABLE);
});

test("a relay error other than a refusal while typing is asked again by the first Pair (#1795)", async () => {
  const { asked, answers, lookups } = relay(SERVER_ERROR, REFUSED);
  typeEach(lookups, "AB3K9XQZ");
  await Promise.all(answers);
  expect(await lookups.offer("AB3K9XQZ")).toEqual(REFUSED_OFFER);
  expect(asked).toEqual(["AB3", "AB3"]);
  // The first Pair's refusal is the one it saw, so a second Pair is the explicit retry that asks again (#1316).
  await lookups.offer("AB3K9XQZ");
  expect(asked).toEqual(["AB3", "AB3", "AB3"]);
});

test("a lookup still in flight when Pair is pressed is awaited, not asked twice (#1795)", async () => {
  const { asked, lookups } = relay(UNREACHABLE);
  typeEach(lookups, "AB3K9XQZ");
  expect(await lookups.offer("AB3K9XQZ")).toEqual(UNREACHABLE);
  expect(asked).toEqual(["AB3"]);
});

test("a pasted code with no typing is looked up once by Pair", async () => {
  const { asked, lookups } = relay();
  await lookups.offer("AB3K9XQZ");
  expect(asked).toEqual(["AB3"]);
});

test("typedSlot reads a slot only from something that can still be a code", () => {
  expect(typedSlot("ab")).toBeNull();
  expect(typedSlot("ab3")).toBe("AB3");
  expect(typedSlot("ab3k 9xqz")).toBe("AB3");
  expect(typedSlot("AB3K9XQZ1")).toBeNull();
  expect(typedSlot("https://web.example/pair#x")).toBeNull();
});
