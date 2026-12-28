import { resultMismatch } from "../../src/hc/result-check.ts";
import { isRaw, type Raw } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";

// Replies with every field hc's schema requires, for the fakes to build on.

export const statusReply = (name = "here", id = `core-${name}`): Raw => ({
  core: { id, name },
  version: "0.1.21",
  pid: 1,
  uptime_ms: 0,
  holders: [],
  live: 0,
  finished: 0,
});

export const machineRow = (name: string, more: Raw = {}): Raw => ({
  id: `core-${name}`,
  name,
  target: name,
  host: name,
  version: "0.1.21",
  state: "connected",
  ...more,
});

export const terminalRow = (address: string, more: Raw = {}): Raw => ({
  address,
  labels: {},
  argv: ["sh"],
  cwd: "/",
  state: "live",
  created_ms: 0,
  screen: "main",
  cols: 80,
  rows: 24,
  ...more,
});

export const execReply = (more: Raw = {}): Raw => ({
  code: 0,
  signal: null,
  stdout: "",
  stderr: "",
  truncated: false,
  timed_out: false,
  ms: 1,
  ...more,
});

/** A document as hc gives it back: the same value, every object's keys sorted. */
export const asStored = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(asStored);
  if (!isRaw(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .toSorted()
      .map((key) => [key, asStored(value[key])]),
  );
};

/**
 * Wraps a fake so that an answer hc could not have given fails the test that got it. A fake that
 * is kinder than hc hides defects; this keeps every fake's own answers inside hc's schema.
 */
export const asHcAnswers =
  (fake: Rpc): Rpc =>
  async (method, params) => {
    const reply = await fake(method, params);
    const wrong = resultMismatch(method, reply);
    if (wrong !== undefined)
      throw new Error(`the fake's ${method} answer is not one hc gives: ${wrong}`);
    return reply;
  };
