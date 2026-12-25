import { encodeFrame, FrameKind, HEADER_BYTES, RPC_CHANNEL } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Link } from "./link.ts";
import { FILE_SCRIPTS } from "./mcp/file-tools.ts";
import { judgeCall, type OwnState, withoutOwnState } from "./own-state-link.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "dh-own-")));
const own = join(root, "work", "unusual");
mkdirSync(own, { recursive: true });
writeFileSync(join(own, "host-keys.json"), "{}");
symlinkSync(own, join(root, "link"), "junction");
const state: OwnState = { dirs: [own], place: { platform: process.platform, home: root, cwd: tmpdir() } };
const judge = (method: string, params: object) => judgeCall({ id: 1, method, params }, state);
const script = (text: string, ...values: readonly string[]) => ({ argv: ["sh", "-c", text, "sh", ...values] });

test("a file command from another machine for this host's own folder is refused, by whatever path", () => {
  for (const path of [
    join(own, "host-keys.json"),
    join(root, "link", "host-keys.json"),
    // Not there yet: the nearest folder that is decides.
    join(own, "new", "file.json"),
    // A relative path starts at the home folder, or at the call's own.
    "work/unusual/host-keys.json",
    "~/link",
  ]) {
    for (const method of ["file.read", "file.write", "file.edit"])
      expect([method, path, judge(method, { path })]).toEqual([method, path, "refused"]);
    for (const text of FILE_SCRIPTS)
      expect([path, judge("machine.exec", script(text, path))]).toEqual([path, "refused"]);
  }
  expect(judge("file.read", { path: "host-keys.json", cwd: own })).toBe("refused");
  // A core answers a call that names it as one without a name.
  expect(judge("file.read", { path: own, on: "this-machine" })).toBe("refused");
});

test("everything else passes as it came: other files, other commands", () => {
  for (const path of [join(root, "work", "notes.txt"), "work/new.txt", join(root, "work", "unusual-notes")])
    expect(judge("file.read", { path })).toBeUndefined();
  expect(judge("file.read", { path: "work/notes.txt", on: "third" })).toBeUndefined();
  expect(judge("machine.exec", { argv: ["cat", join(own, "host-keys.json")] })).toBeUndefined();
  expect(judge("machine.exec", { line: `cat ${own}` })).toBeUndefined();
  expect(judge("doc.get", { name: own })).toBeUndefined();
});

test("a search that starts above the folder leaves it out by its own name", () => {
  const call = script(FILE_SCRIPTS.grep, root, "word", "-i", "doriface-host", "herdr-core");
  expect(judge("machine.exec", { ...call, timeout: 60 })).toEqual({
    id: 1,
    method: "machine.exec",
    params: { ...script(FILE_SCRIPTS.grep, root, "word", "-i", "unusual", "unusual"), timeout: 60 },
  });
});

test.skipIf(process.platform === "win32")(
  "a search starts where its path leads: the .. after a link goes up from there",
  () => {
    mkdirSync(join(root, "work", "beside"));
    symlinkSync(join(root, "work", "beside"), join(root, "side"));
    const call = script(FILE_SCRIPTS.grep, "side/..", "word", "-s", "doriface-host", "herdr-core");
    expect(judge("machine.exec", call)).toEqual({
      id: 1,
      method: "machine.exec",
      params: script(FILE_SCRIPTS.grep, "side/..", "word", "-s", "unusual", "unusual"),
    });
  },
);

const text = (parts: readonly Uint8Array[]): string => parts.map((part) => new TextDecoder().decode(part)).join("");

/** A core that keeps what it is sent, and a link in front of it. */
function linked() {
  const sent: Uint8Array[] = [];
  let toClient: ((bytes: Uint8Array) => unknown) | undefined;
  let closed = false;
  const core: Link = {
    async send(bytes) {
      sent.push(bytes.slice());
    },
    onData: (handler) => void (toClient = handler),
    onClose: () => undefined,
    close: () => void (closed = true),
  };
  const link = withoutOwnState(core, state, () => undefined);
  const got: Uint8Array[] = [];
  link.onData((bytes) => void got.push(bytes.slice()));
  return {
    link,
    fromCore: (bytes: Uint8Array) => void toClient?.(bytes),
    sent: () => text(sent.splice(0)),
    got: () => got.splice(0),
    isClosed: () => closed,
  };
}
const line = (value: object) => new TextEncoder().encode(`${JSON.stringify(value)}\n`);
const rpc = (value: object) =>
  encodeFrame(RPC_CHANNEL, FrameKind.Data, new TextEncoder().encode(JSON.stringify(value)));

test("the core never sees the refused call, and the answer goes between two of the core's frames", async () => {
  const { link, fromCore, sent, got } = linked();
  await link.send(line({ id: 0, method: "hello", params: { framed: true } }));
  fromCore(line({ id: 0, result: { framed: true } }));
  sent();
  got();
  const terminal = encodeFrame(7, FrameKind.Data, new Uint8Array(40).fill(65));
  fromCore(terminal.subarray(0, 20));
  const refused = rpc({ id: 5, method: "file.read", params: { path: own } });
  await link.send(refused.subarray(0, 12));
  await link.send(refused.subarray(12));
  await link.send(rpc({ id: 6, method: "file.read", params: { path: "work/notes.txt" } }));
  expect(sent()).toContain('"id":6');
  // The terminal's frame is whole before anything else is said.
  expect(got()).toEqual([terminal.subarray(0, 20)]);
  fromCore(terminal.subarray(20));
  const [rest, answer = new Uint8Array(0)] = got();
  expect(rest).toEqual(terminal.subarray(20));
  expect(JSON.parse(new TextDecoder().decode(answer.subarray(HEADER_BYTES)))).toEqual({
    jsonrpc: "2.0",
    id: 5,
    error: { code: -32000, message: "that path is the host's private state", data: { kind: "refused" } },
  });
});

test("a file command before the connection has frames ends it", async () => {
  const { link, sent, isClosed } = linked();
  await link.send(line({ id: 1, method: "file.read", params: { path: own } }));
  expect([sent(), isClosed()]).toEqual(["", true]);
});
