import { describe, expect, test } from "bun:test";
import { FrameKind } from "@doriface/protocol";
import { HcConnection } from "./connection.ts";
import { resumeOf } from "./resume-position.ts";
import { FakeCore } from "./testing/fake-core.ts";
import { ATTACH_REPLY, concatBytes, FIRST_PAINT, frame, HELLO_REPLY_LINE, withId } from "./testing/fixtures.ts";

const CHANNEL = 2;
const COUNTING_HELLO = HELLO_REPLY_LINE.replace('"resize_notifications"]', '"resize_notifications","positions"]');

function positionPayload(epoch: number, offset: number): Uint8Array {
  const payload = new Uint8Array(16);
  const view = new DataView(payload.buffer);
  view.setBigUint64(0, BigInt(epoch), true);
  view.setBigUint64(8, BigInt(offset), true);
  return payload;
}

async function attach(hello: string, reply = ATTACH_REPLY) {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${hello}\n`);
  const params = { terminal: "t1", cols: 100, rows: 30, positions: true, since: { epoch: 7, offset: 40 } };
  const attaching = (await opening).attach(params);
  const request = await core.waitRequest("terminal.attach");
  core.push(frame(0, 0, withId(reply, Number(request.id))));
  return { core, request, stream: await attaching };
}

describe("resume positions", () => {
  test("DATA beyond the last exact offset disables resume until a new POSITION", async () => {
    const { stream } = await attach(COUNTING_HELLO);
    const seen: string[] = [];
    stream.onData((bytes) => seen.push(new TextDecoder().decode(bytes)));
    const send = (kind: number, payload: Uint8Array) => stream.frame({ channel: CHANNEL, kind, payload });
    send(FrameKind.Position, positionPayload(7, Number.MAX_SAFE_INTEGER - 1));
    send(FrameKind.Data, new TextEncoder().encode("a"));
    expect(stream.position).toEqual({ epoch: 7, offset: Number.MAX_SAFE_INTEGER });
    send(FrameKind.Data, new TextEncoder().encode("b"));
    expect(stream.position).toBeNull();
    expect(seen).toEqual(["a", "b"]);
    send(FrameKind.Position, positionPayload(8, 0));
    expect(stream.position).toEqual({ epoch: 8, offset: 0 });
  });

  test("a core that does not count positions is sent neither field", async () => {
    const { request } = await attach(HELLO_REPLY_LINE);
    expect(request.params).not.toHaveProperty("positions");
    expect(request.params).not.toHaveProperty("since");
  });

  test("a core that counts them gets both, and the stream's place is its last POSITION plus the output since", async () => {
    const reply = ATTACH_REPLY.replace('"channel":', '"resume":"exact","channel":');
    const { core, request, stream } = await attach(COUNTING_HELLO, reply);
    expect(request.params).toMatchObject({ positions: true, since: { epoch: 7, offset: 40 } });
    expect(resumeOf(stream.attachResult)).toBe("exact");
    expect(stream.position).toBeNull();
    const seen = new Promise<void>((resolve) => {
      let bytes = 0;
      stream.onData((data) => {
        bytes += data.byteLength;
        if (bytes === 4 + new TextEncoder().encode(FIRST_PAINT).byteLength) resolve();
      });
    });
    core.push(
      concatBytes(
        frame(CHANNEL, FrameKind.Data, "abcd"),
        frame(CHANNEL, FrameKind.Position, positionPayload(7, 44)),
        frame(CHANNEL, FrameKind.Data, FIRST_PAINT),
      ),
    );
    await seen;
    expect(stream.position).toEqual({ epoch: 7, offset: 44 + new TextEncoder().encode(FIRST_PAINT).byteLength });
  });
});
