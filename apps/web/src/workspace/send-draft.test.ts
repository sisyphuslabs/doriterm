import { expect, test } from "bun:test";
import { dispatchPaste, takeAfterPaste, type TerminalPort } from "../terminal/terminal-port.ts";
import { draftAfterSend, sendDraft } from "./send-draft.ts";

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
  const sent: string[] = [];
  sendDraft(port, "echo hi", () => sent.push("echo hi"));
  sendDraft(port, "", () => sent.push(""));
  expect(order).toEqual(['send:"echo hi\\r"', 'send:"\\r"']);
  expect(sent).toEqual(["echo hi", ""]);
});

test("a draft of several lines is pasted, and Return waits until the paste is in (#2773)", () => {
  const { port, order, held } = recording();
  const sent: string[] = [];
  sendDraft(port, "one\ntwo", () => sent.push("one\\ntwo"));
  expect(order).toEqual(['paste:"one\\ntwo"']);
  expect(held).toHaveLength(1);
  expect(sent).toEqual([]);
  held[0]?.();
  expect(order).toEqual(['paste:"one\\ntwo"', 'send:"\\r"']);
  expect(sent).toEqual(["one\\ntwo"]);
});

test("a cancelled paste keeps the draft, and its Return never follows a later send (#2773)", () => {
  const { port, order } = recording();
  // The real dispatch, with a listener that holds the paste as paste protection does.
  const terminal = new EventTarget();
  let pending: (() => void) | undefined;
  terminal.addEventListener("paste", (event) => {
    pending = takeAfterPaste(event);
  });
  const held: TerminalPort = { ...port, paste: (_text, after) => dispatchPaste(terminal, new Event("paste"), after) };
  let draft = "one\ntwo";
  const send = (): void => {
    const text = draft;
    sendDraft(held, text, () => (draft = draftAfterSend(draft, text)));
  };
  send();
  expect(pending).toBeDefined();
  // Cancel: the dialog drops the held paste and what waited on it.
  pending = undefined;
  expect(draft).toBe("one\ntwo");
  expect(order).toEqual([]);
  draft = "seven";
  send();
  expect(order).toEqual(['send:"seven\\r"']);
  expect(draft).toBe("");
});

test("a held send clears the draft it started with and keeps text typed while it waited", () => {
  expect(draftAfterSend("one\ntwo", "one\ntwo")).toBe("");
  expect(draftAfterSend("new text", "one\ntwo")).toBe("new text");
});

test("with no terminal attached nothing is sent", () => {
  expect(() => sendDraft(null, "one\ntwo")).not.toThrow();
});

test("a draft of several lines returns the focus to the card once its Return is out (#2773)", () => {
  const { port, order, held } = recording();
  const refocused: string[] = [];
  sendDraft(
    port,
    "one\ntwo",
    () => refocused.push(`sent after ${order.length} sends`),
    () => refocused.push(`focus after ${order.length} sends`),
  );
  expect(refocused).toEqual([]);
  held[0]?.();
  expect(order).toEqual(['paste:"one\\ntwo"', 'send:"\\r"']);
  expect(refocused).toEqual(["sent after 2 sends", "focus after 2 sends"]);
});

test("declining a protected multiline Send cancels staging without typing Return", () => {
  const { port, held, order } = recording();
  let cancelled = false;
  sendDraft(port, "a\nb", none, none, () => {
    cancelled = true;
  });
  const pending: ((() => void) & { cancel?: () => void }) | undefined = held[0];
  pending?.cancel?.();
  expect(cancelled).toBe(true);
  expect(order).toEqual(['paste:"a\\nb"']);
});
