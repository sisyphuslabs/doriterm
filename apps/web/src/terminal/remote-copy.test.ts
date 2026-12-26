import { expect, test } from "bun:test";
import { RemoteCopy } from "./remote-copy.ts";

const bytes = (s: string) => new TextEncoder().encode(s);
const osc = (data: string) => `\x1b]52;c;${data}\x07`;
const valid = osc(btoa("selected"));

test("Codex UTF-8 survives every split, either terminator and surrounding paint", () => {
  const text = "코드\n🙂  ";
  for (const end of ["\x07", "\x1b\\"]) {
    const output = bytes(`\x1b[0m\x1b]52;c;${Buffer.from(text).toString("base64")}${end}\x1b[2J`);
    for (let i = 0; i <= output.length; i++) {
      const reader = new RemoteCopy();
      reader.request(true);
      const results = [reader.read(output.slice(0, i)), reader.read(output.slice(i))];
      expect(results.filter(Boolean)).toEqual([{ text, direct: true }]);
    }
  }
});

test("broadcast, replay, stale fragments and repeated writes grant no additional copies", () => {
  const viewer = new RemoteCopy();
  const observer = new RemoteCopy();
  expect(viewer.read(bytes(valid))).toBeNull();
  viewer.request(true);
  viewer.read(bytes(valid.slice(0, -1)));
  viewer.cancel();
  viewer.request(false);
  expect(viewer.read(bytes("\x07"))).toBeNull();
  expect(observer.read(bytes(valid))).toBeNull();
  expect(viewer.read(bytes(valid + osc(btoa("again"))))).toEqual({ text: "selected", direct: false });
  expect(viewer.read(bytes(valid))).toBeNull();
});

test("ignore read queries, clears, other selections, invalid data and oversized payloads", () => {
  const reader = new RemoteCopy();
  reader.request(true);
  for (const invalid of [
    osc("?"),
    osc(""),
    valid.replace(";c;", ";p;"),
    osc("!"),
    osc("/w=="),
    osc(btoa("a".repeat(100001))),
    osc("a".repeat(140000)),
  ]) {
    expect(reader.read(bytes(invalid))).toBeNull();
  }
  expect(reader.read(bytes(osc(btoa("x".repeat(100000)))))?.text.length).toBe(100000);
});
