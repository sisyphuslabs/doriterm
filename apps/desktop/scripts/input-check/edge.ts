/**
 * TLS in front of a relay on this computer, on the three ports the hosted relay's name is dialed at, with `delay` ms added
 * each way for a page or app. Without a relay's port it runs the tests' own stand-in, which knows no credit and no limits.
 * Usage: bun edge.ts <folder with key.pem and cert.pem> <first port> <relay's port or 0> <delay>
 */
import { FakeRelay } from "@doriface/host/testing";
import { readFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import tls from "node:tls";

const [folder = "", first = "0", given = "0", delay = "0"] = process.argv.slice(2);
const relay = given === "0" ? new URL(new FakeRelay().url).port : given;
const options = {
  key: readFileSync(join(folder, "key.pem")),
  cert: readFileSync(join(folder, "cert.pem")),
  ALPNProtocols: ["http/1.1"],
};
let count = 0;
for (const at of [0, 1, 2])
  tls
    .createServer(options, (near) => {
      count += 1;
      const own = `${(count >> 8) & 255}.${count & 255}`;
      const far = net.connect(Number(relay), "127.0.0.1");
      let head = Buffer.alloc(0);
      let started = false;
      let wait = 0;
      const later = (to: net.Socket, bytes: Buffer): void =>
        void setTimeout(() => to.destroyed || to.write(bytes), wait);
      const end = (): void =>
        void setTimeout(() => {
          near.destroy();
          far.destroy();
        }, wait + 20);
      near.setNoDelay(true);
      far.setNoDelay(true);
      near.on("data", (bytes: Buffer) => {
        if (started) return later(far, bytes);
        head = Buffer.concat([head, bytes]);
        if (!head.includes("\r\n\r\n")) return undefined;
        started = true;
        const text = head.toString("latin1");
        const line = text.indexOf("\r\n") + 2;
        const client = text.startsWith("GET /v1/client/");
        wait = client ? Number(delay) : 0;
        // The relay counts connections by the address the edge names: each gets its own.
        const from = `CF-Connecting-IP: ${client ? "198.18" : "198.51"}.${own}\r\n`;
        return later(far, Buffer.from(text.slice(0, line) + from + text.slice(line), "latin1"));
      });
      far.on("data", (bytes: Buffer) => later(near, bytes));
      for (const socket of [near, far]) {
        socket.on("close", end);
        socket.on("error", end);
      }
    })
    .listen(Number(first) + at, "127.0.0.1");
console.log("listening");
