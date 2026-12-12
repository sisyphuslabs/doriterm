import { expect, test } from "bun:test";
import { parseMeshStatus } from "./mesh-status-parse.ts";
import { status } from "./testing/mesh-status.ts";

test("the relay sessions by class are read when present, absent from older hosts, and a broken one refuses the document (#3488)", () => {
  const sessions = { devices: 2, peers: 29, other: 1 };
  expect(parseMeshStatus(status)?.sessions).toBeUndefined();
  expect(parseMeshStatus({ ...status, sessions })?.sessions).toEqual(sessions);
  expect(parseMeshStatus({ ...status, sessions: { ...sessions, peers: -1 } })).toBeUndefined();
  expect(parseMeshStatus({ ...status, sessions: { devices: 2, peers: 29 } })).toBeUndefined();
});
