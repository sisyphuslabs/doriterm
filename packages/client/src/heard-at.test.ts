import { expect, test } from "bun:test";
import { MAX_PAYLOAD_BYTES } from "@doriface/protocol";
import { HcConnection } from "./connection.ts";
import type { ByteLink } from "./link.ts";
import { FakeCore } from "./testing/fake-core.ts";
import { HELLO_REPLY_LINE, STATUS_REPLY, withId } from "./testing/fixtures.ts";

async function opened(heardAt?: () => number | undefined) {
  const core = new FakeCore();
  const { client } = core;
  const link: ByteLink = {
    send: (bytes) => client.send(bytes),
    onData: (listener) => client.onData(listener),
    onClose: (listener) => client.onClose(listener),
    close: () => client.close(),
    ...(heardAt === undefined ? {} : { heardAt }),
  };
  const opening = HcConnection.open(link);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  return { core, connection: await opening };
}
const later = (at: number): Promise<void> =>
  new Promise((resolve) => {
    const look = (): unknown => (performance.now() > at ? resolve() : setTimeout(look, 0));
    look();
  });
const upload = (connection: HcConnection): Promise<unknown> =>
  connection.call("file.write", { path: "/tmp/big", data: "x".repeat(70 << 10) } as never);

test("heardAt moves with the core's frames, not with what is sent", async () => {
  const { core, connection } = await opened();
  const before = connection.heardAt;
  await later(before);
  const status = connection.call("server.status");
  const request = await core.waitRequest("server.status");
  expect(connection.heardAt).toBe(before);
  core.pushFrame(0, 0, withId(STATUS_REPLY, Number(request.id)));
  await status;
  expect(connection.heardAt).toBeGreaterThan(before);
});

test("without credit, a large request counts as life until it is answered: it may be all that keeps the line quiet", async () => {
  const { core, connection } = await opened(() => undefined);
  const sent = upload(connection);
  const request = await core.waitRequest("file.write");
  expect(connection.uploading).toBe(true);
  const during = connection.heardAt;
  await later(during);
  expect(connection.heardAt).toBeGreaterThan(during);
  core.pushFrame(0, 0, withId(STATUS_REPLY, Number(request.id)));
  await sent;
  expect(connection.uploading).toBe(false);
  const after = connection.heardAt;
  await later(after);
  expect(connection.heardAt).toBe(after);
});

test("a cancelled upload counts until a later request is answered: requests arrive in order, so it is there by then", async () => {
  const { core, connection } = await opened();
  const earlier = connection.call("server.status");
  const first = await core.waitRequest("server.status");
  const cancel = new AbortController();
  const params = { argv: ["cat"], input: "x".repeat(70 << 10) };
  const sent = connection.call("machine.exec", params, { signal: cancel.signal });
  await core.waitRequest("machine.exec");
  cancel.abort(new Error("no longer wanted"));
  await expect(sent).rejects.toThrow("no longer wanted");
  core.pushFrame(0, 0, withId(STATUS_REPLY, Number(first.id)));
  await earlier;
  expect(connection.uploading).toBe(true);
  const next = connection.call("server.status");
  await core.waitFrame(() => core.requests().length === 3);
  core.pushFrame(0, 0, withId(STATUS_REPLY, Number(core.requests()[2]?.id)));
  await next;
  expect(connection.uploading).toBe(false);
  connection.close();
});

test("a request too large to send is no upload", async () => {
  const { connection } = await opened();
  const params = { path: "/tmp/big", data: "x".repeat(MAX_PAYLOAD_BYTES) };
  await expect(connection.call("file.write", params as never)).rejects.toThrow("exceeds");
  expect(connection.closed).toBe(false);
  expect(connection.uploading).toBe(false);
  connection.close();
});

test("a link that reports credit is believed, during an upload too, so one that dies then is noticed", async () => {
  let credit = performance.now() + 1_000;
  const { core, connection } = await opened(() => credit);
  void upload(connection).catch(() => undefined);
  await core.waitRequest("file.write");
  expect(connection.heardAt).toBe(credit);
  credit += 500;
  expect(connection.heardAt).toBe(credit);
  connection.close();
});
