import { expect, test } from "bun:test";
import type { TerminalPort } from "../terminal/terminal-port.ts";
import { sendDraft } from "./send-draft.ts";

const none = (): void => undefined;

/** A port that records what reaches it, and holds each paste's `after` until the test lets the paste through. */
function recording() {
  const order: string[] = [];
  const held: (() => void)[] = [];
  const port: TerminalPort = {
    send: (data) => void order.push(`send:${JSON.stringify(String(data))}`),
    paste: (text, after) => {
      order.push(`paste:${JSON.stringify(text)}`);
      if (after !== undefined) held.push(after);
    },
    pasteFiles: none,
    commitComposition: none,
    focus: none,
    letGo: none,
    quiet: none,
  };
  return { port, order, held };
}

test("a single line is typed with its Return, as before (#2773)", () => {
  const { port, order } = recording();
  sendDraft(port, "echo hi");
  sendDraft(port, "");
  expect(order).toEqual(['send:"echo hi\\r"', 'send:"\\r"']);
});

test("a draft of several lines is pasted, and Return waits until the paste is in (#2773)", () => {
  const { port, order, held } = recording();
  sendDraft(port, "one\ntwo");
  expect(order).toEqual(['paste:"one\\ntwo"']);
  expect(held).toHaveLength(1);
  held[0]?.();
  expect(order).toEqual(['paste:"one\\ntwo"', 'send:"\\r"']);
});

test("with no terminal attached nothing is sent", () => {
  expect(() => sendDraft(null, "one\ntwo")).not.toThrow();
});

test("a draft of several lines returns the focus to the card once its Return is out (#2773)", () => {
  const { port, order, held } = recording();
  const refocused: string[] = [];
  sendDraft(port, "one\ntwo", () => refocused.push(`focus after ${order.length} sends`));
  expect(refocused).toEqual([]);
  held[0]?.();
  expect(order).toEqual(['paste:"one\\ntwo"', 'send:"\\r"']);
  expect(refocused).toEqual(["focus after 2 sends"]);
});
