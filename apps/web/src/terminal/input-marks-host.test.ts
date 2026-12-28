import { expect, test } from "bun:test";
import { encodeFrame, FrameKind } from "@doriface/protocol";
import { withoutLateInput } from "../../../host/src/late-input/late-input.ts";
import { FakeCore } from "../../../host/src/testing/fake-core.ts";
import { HELLO } from "../../../host/src/testing/hc-session.ts";
import { InputMarks } from "./input-marks.ts";

// The page's pieces against the host's own filter: what the one marks, the other judges.
const KB = 1024;
const CHANNEL = 4;
const CORE = "00d1f2a3b4c5d6e7f8091a2b3c4d5e6f";
const text = new TextDecoder();
const HELLO_REPLY = new TextEncoder().encode(
  `{"jsonrpc":"2.0","id":0,"result":{"framed":true,"core":{"id":"${CORE}"}}}\n`,
);

const typedBytes = 16 * KB;

test("a paste of 40 KB, silent for 11 s inside the piece behind its first 16 KB: nothing from there on arrives", async () => {
  let now = 1_000_000;
  const core = new FakeCore();
  const page: Uint8Array[] = [];
  const link = withoutLateInput(
    core,
    () => {},
    () => now,
  );
  link.onData((bytes) => void page.push(bytes.slice()));
  await link.send(HELLO);
  await core.reply(HELLO_REPLY);

  const paste = Buffer.from(`\u001b[200~${"x".repeat(40 * KB)}\n\u001b[201~`);
  const marks = new InputMarks(CHANNEL);
  const typed = {
    core: CORE,
    at: now,
    paste: true,
    behindPaste: false,
    behindUpload: false,
    lineBegun: false,
    nth: 1,
  };
  const pieces = marks.pieces(paste, typed);
  // One write, as the page sends a paste.
  const write = Buffer.concat(pieces.flatMap(({ mark, bytes }) => [mark, encodeFrame(CHANNEL, FrameKind.Data, bytes)]));
  const perPiece = write.byteLength - paste.byteLength;
  const cut = 17 * KB + Math.ceil(perPiece / pieces.length) * Math.ceil((17 * KB) / (pieces[0]?.bytes.byteLength ?? 1));
  void link.send(new Uint8Array(write.subarray(0, cut)));
  now += 11_000;
  void link.send(new Uint8Array(write.subarray(cut)));

  const arrived = core.frames().filter((frame) => frame.channel === CHANNEL && frame.kind === FrameKind.Data);
  const got = Buffer.concat(arrived.map(({ payload }) => payload));
  expect(got.byteLength).toBe(typedBytes);
  expect(Buffer.compare(got, paste.subarray(0, typedBytes))).toBe(0);

  const told = /\{"reason":"late_input","from":(\d+)\}/u.exec(text.decode(page.at(-1)));
  const from = Number(told?.[1]);
  expect(from).toBe(arrived.length);
  expect(marks.refused(from)).toMatchObject({ started: true, paste: { first: 0, typedBytes }, pasteOpen: true });
});
