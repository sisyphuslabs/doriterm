import { afterEach, expect, test } from "bun:test";
import { once } from "node:events";
import { connect, createServer, type Socket } from "node:net";
import { Budget, Line } from "../scripts/input-check/line.ts";

const undo: (() => void)[] = [];
afterEach(() => {
  for (const step of undo.splice(0)) step();
});

/** A server that answers every line with its echo, reached through `line`. */
async function through(...lines: readonly Line[]) {
  const server = createServer((socket) => socket.on("error", () => undefined).pipe(socket));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  undo.push(() => server.close(), ...lines.map((line) => () => line.close()));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no port");
  const proxies = await Promise.all(lines.map((line) => line.listen()));
  return proxies.map((proxy) => async (): Promise<Socket> => {
    const socket = connect(Number(new URL(proxy).port), "127.0.0.1").on("error", () => undefined);
    undo.push(() => socket.destroy());
    socket.write(`CONNECT 127.0.0.1:${address.port} HTTP/1.1\r\n\r\n`);
    await new Promise<void>((resolve, reject) => {
      socket
        .once("data", () => resolve())
        .once("close", () => reject(new Error("the line is closed")));
    });
    return socket;
  });
}
const closed = (socket: Socket): Promise<void> =>
  new Promise((resolve) => socket.on("close", () => resolve()));
const echo = async (socket: Socket, text: string): Promise<string> => {
  socket.write(text);
  const [bytes]: unknown[] = await once(socket, "data");
  return String(bytes);
};

test("two lines share one count, and a connection over it waits until it is wanted no more or the check stops", async () => {
  const budget = new Budget("127.0.0.1", 3);
  const [page, host] = [new Line(budget), new Line(budget)];
  const [fromPage, fromHost] = await through(page, host);
  if (fromPage === undefined || fromHost === undefined) throw new Error("no way through");
  await Promise.all([fromPage(), fromHost(), fromPage()]);
  expect(budget.used()).toBe(3);
  const fourth = fromHost().then(
    () => "opened",
    () => "ended",
  );
  await budget.room(0);
  expect([budget.total, budget.most, page.opened, host.opened]).toEqual([3, 3, 2, 1]);
  budget.stopped = "a refusal";
  expect(await budget.take(() => true)).toBe(false);
  expect(budget.total).toBe(3);
  host.cut();
  void fourth;
});

test("the count forgets a connection after a minute", async () => {
  const budget = new Budget("relay", 1);
  await budget.take(() => true);
  expect(budget.used(Date.now() + 59_000)).toBe(1);
  expect(budget.used(Date.now() + 61_000)).toBe(0);
});

test("a cut line ends what is open and opens nothing until it is back; a silent one ends nothing and lets new ones through", async () => {
  const line = new Line(new Budget("127.0.0.1", 10));
  const [open] = await through(line);
  if (open === undefined) throw new Error("no way through");
  const first = await open();
  expect(await echo(first, "one")).toBe("one");
  line.silence();
  let heard = false;
  first.on("data", () => (heard = true));
  first.write("two");
  const second = await open();
  expect(await echo(second, "three")).toBe("three");
  expect([heard, first.destroyed]).toEqual([false, false]);
  const ended = Promise.all([closed(first), closed(second)]);
  line.cut();
  await ended;
  await expect(open()).rejects.toThrow();
  line.restore();
  expect(await echo(await open(), "four")).toBe("four");
});
