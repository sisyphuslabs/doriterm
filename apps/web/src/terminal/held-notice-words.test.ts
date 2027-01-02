import type { MachineView } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { checkFirst, unknownNotice } from "./held-notice-words.ts";
import type { Hold } from "./typing-state.ts";

const hold = (why: Hold["why"], longer = false): Hold => ({
  why,
  what: "typing",
  longer,
  since: null,
  beat: false,
  interrupt: null,
});
const OLD_LINE = "The old line may still be there. Check it before you type on.";

test("a Ctrl+C that may not have cleared the line: the notice says to check the old line, whatever else befell", () => {
  expect(checkFirst(hold("behind signal"), { lineBegun: true, clearInDoubt: true })).toBe(OLD_LINE);
  expect(checkFirst(hold("unknown"), { lineBegun: true, clearInDoubt: true })).toBe(OLD_LINE);
  expect(checkFirst(hold("unknown", true), { lineBegun: true, clearInDoubt: true })).toBe(
    `The connection was away for more than 10 seconds. ${OLD_LINE}`,
  );
});

test("without that doubt every case keeps its words", () => {
  const begun = { lineBegun: true, clearInDoubt: false };
  expect(checkFirst(hold("not sent"), begun)).toBe("The start of your line did arrive. Check it before you type on.");
  expect(checkFirst(hold("unknown"), begun)).toBe("Check the terminal before you type on.");
  expect(checkFirst(hold("not sent"), { lineBegun: false, clearInDoubt: false })).toBeNull();
});

// #5322: a machine added by hand over ssh or with a command still runs typed input once its line is back; a mesh member
// and this page's own computer may have lost it.

/** A machine as `machine.list` reports it, reached over ssh unless the test reaches it another way. */
const view = (name: string, target: string, via?: true): MachineView => ({
  host: name,
  id: `${name}-id`,
  name,
  state: "connected",
  target,
  ...(via ? { via: true } : {}),
  version: "0.1.29",
});

/** A computer that joined the mesh and runs our host: the pinned `connect --mesh` line (mesh/groups.ts). */
const memberLine = `exec '/opt/doriface/bin/doriface-host' connect --mesh --state-dir '/var/lib/doriface' ${"a".repeat(25)}q`;
/** A machine another computer added by hand, listed here through that member's `connect --attached` line (#2997). */
const attachedLine = `exec '/opt/doriface/bin/doriface-host' connect --attached --state-dir '/var/lib/doriface' ${"a".repeat(25)}q box`;

const ADDED_BY_HAND = {
  title: "Typed input may still run later",
  hint: "Check the terminal before you type again.",
};
const MAY_NOT_HAVE_ARRIVED = {
  title: "Typed input may not have arrived",
  hint: "Check the terminal before you type on.",
};

test("a hand-added machine on the computer the page is connected to says the input may still run later", () => {
  expect(unknownNotice("box/t1", [view("box", "build@box.local")])).toEqual(ADDED_BY_HAND);
});

test("a hand-added machine added with a command says the input may still run later", () => {
  const command = view("build-box", "sh -c 'exec env bun machine-connect.ts' sh", true);
  expect(unknownNotice("build-box/t7", [command])).toEqual(ADDED_BY_HAND);
});

test("a hand-added machine on another computer of the mesh says the input may still run later", () => {
  expect(unknownNotice("box/t1", [view("box", attachedLine, true)])).toEqual(ADDED_BY_HAND);
});

test("one whose computer cuts its line off when it falls silent says the input may not have arrived (#5322)", () => {
  expect(unknownNotice("box/t1", [view("box", attachedLine, true)], true)).toEqual(MAY_NOT_HAVE_ARRIVED);
});

test("a mesh member keeps saying the input may not have arrived", () => {
  expect(unknownNotice("build/t1", [view("build", memberLine, true)])).toEqual(MAY_NOT_HAVE_ARRIVED);
  const fromWindows = `"C:\\Program Files\\doriface-host.exe" connect --mesh --state-dir "C:\\state" ${"a".repeat(25)}q`;
  expect(unknownNotice("build/t1", [view("build", fromWindows, true)])).toEqual(MAY_NOT_HAVE_ARRIVED);
});

test("this page's own computer keeps saying the input may not have arrived", () => {
  expect(unknownNotice("t7", [view("box", "build@box.local")])).toEqual(MAY_NOT_HAVE_ARRIVED);
});

test("until machine.list has answered, a machine that is not this page's own uses the words for one added by hand", () => {
  expect(unknownNotice("box/t1", [])).toEqual(ADDED_BY_HAND);
});

test("a machine added by hand: its own words, and with a Ctrl+C in doubt the old line first", () => {
  const { hint } = unknownNotice("box/t1", [view("box", "build@box.local")]);
  expect(checkFirst(hold("unknown", true), { lineBegun: false, clearInDoubt: false }, hint)).toBe(
    "The connection was away for more than 10 seconds. Check the terminal before you type again.",
  );
  expect(checkFirst(hold("unknown"), { lineBegun: true, clearInDoubt: true }, hint)).toBe(OLD_LINE);
});
