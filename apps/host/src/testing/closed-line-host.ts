// A host's line.sock whose first granted line is closed already: `closed-line-host.ts <socket path>`. It says what became of
// the first bridge, and whether a second one is still answered.
import { type ByteLink, LinkClosedError } from "@doriface/client";
import { listenLineSocket } from "../mesh/line-socket.ts";

const path = process.argv[2] ?? "";
const HOST_ID = "a".repeat(26);

const lineOf = (isClosed: boolean): ByteLink => ({
  send: () => {
    if (isClosed) throw new LinkClosedError("relay socket is closed");
  },
  onData: () => () => undefined,
  onClose: () => () => undefined,
  close: () => undefined,
});

/** One bridge: resolves once it was answered, or closed. */
function bridge(until: "answered" | "closed"): Promise<void> {
  const seen = Promise.withResolvers<void>();
  void Bun.connect({
    unix: path,
    socket: {
      open: (socket) => void socket.write(`${JSON.stringify({ v: 1, hostId: HOST_ID })}\n`),
      data: () => {
        if (until === "answered") seen.resolve();
      },
      close: () => seen.resolve(),
    },
  });
  return seen.promise;
}

async function main(): Promise<void> {
  let granted = 0;
  const lines = await listenLineSocket({
    path,
    grant: async () => ({ ok: true, link: lineOf((granted += 1) === 1) }),
    log: () => undefined,
  });
  await bridge("closed");
  console.log("bridge closed");
  await bridge("answered");
  console.log("another is answered");
  lines.stop();
  process.exit(0);
}

void main();
