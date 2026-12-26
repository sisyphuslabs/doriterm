import { expect, test } from "bun:test";
import { hostAnswer, pairAnswer } from "../e2e/rig-answer.ts";

const host = { relay: "ws://relay.test", hostCli: "cli", wrapper: "wrapper", records: "records" };
const pair = { relay: host.relay, hostCli: host.hostCli, bridge: "bridge", lookup: "lookup", webUrl: "web" };

test("a rig must supply its own launch fields", () => {
  expect(hostAnswer(JSON.stringify(host))).toEqual(host);
  expect(pairAnswer(JSON.stringify(pair))).toEqual(pair);
  expect(() => hostAnswer(JSON.stringify(pair))).toThrow("wrapper");
  expect(() => pairAnswer(JSON.stringify(host))).toThrow("bridge");
});

test("a missing or malformed value cannot reach the launch environment", () => {
  for (const invalid of [null, [], true, 0, "", " "]) {
    expect(() => hostAnswer(JSON.stringify({ ...host, relay: invalid }))).toThrow("relay");
    expect(() => pairAnswer(JSON.stringify({ ...pair, hostCli: invalid }))).toThrow("hostCli");
  }
  expect(() => hostAnswer("null")).toThrow("Expected a rig reply");
  expect(() => pairAnswer("[]")).toThrow("Expected a rig reply");
  expect(() => pairAnswer("invalid")).toThrow(SyntaxError);
});
