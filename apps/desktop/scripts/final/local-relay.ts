/**
 * The relay on this computer in place of the hosted one, for a published app and host that know only the hosted name:
 * the line program (line.ts) sends that name's connections here. In front of the relay stands TLS on a port for each the
 * hosted one has, as Cloudflare's edge does, with a certificate made for this one program and removed at its end. No trust
 * setting of the computer is touched: the host is given the certificate, the app its key's fingerprint.
 */
import { FakeRelay } from "@doriface/host/testing";
import { spawn, spawnSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer as createPlainServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:tls";
import { endProcesses } from "../perf/process-memory.ts";
import { until } from "./fault.ts";
import { treeOf } from "./processes.ts";

const PORTS = [443, 8443, 2053];
/** One way, for the page's connections: about what the hosted relay is away. */
const DELAY_MS = 40;

export interface LocalRelay {
  /** The hosted relay's ports, each with the one that answers for it here. */
  readonly ports: ReadonlyMap<number, number>;
  /** Connections that got as far as asking the relay for something, so the certificate was taken. */
  readonly taken: () => { readonly pages: number; readonly hosts: number };
  readonly end: () => void;
}

const listening = (server: {
  listen: (port: number, host: string, done: () => void) => unknown;
  address: () => unknown;
}): Promise<number> =>
  new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve(Number(Reflect.get(Object(server.address()), "port"))));
  });
const freePort = async (): Promise<number> => {
  const server = createPlainServer();
  const port = await listening(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
};

/** Dials from one computer to another, by the one dialed; uplinks have no target. */
const dials = new Map<Socket, string>();
const blocked = new Set<string>();
const stalled = new Set<Socket>();
const pages = new Set<Socket>();
let pagesShut = false;
/** What a line that stands still keeps, in order, until it goes on. */
const kept = new Map<Socket, (() => void)[]>();
/** Ends the lines to these computers and refuses new ones, their uplinks kept; answers with the way back. */
export function blockDials(hostIds: readonly string[], ends = true): () => void {
  for (const id of hostIds) blocked.add(id);
  if (ends) for (const [socket, target] of dials) if (blocked.has(target)) socket.destroy();
  return () => {
    for (const id of hostIds) blocked.delete(id);
  };
}
/** Ends the pages' own lines; they dial again by themselves. Answers how many there were. */
export function cutPages(shut = false): number {
  pagesShut = shut;
  const open = [...pages];
  for (const socket of open) socket.destroy();
  return open.length;
}
export const letPagesIn = (): void => {
  pagesShut = false;
};
/** As a network that changed under them: the open lines to these computers never pass anything again, new ones work. */
export function stallDials(hostIds: readonly string[]): void {
  for (const [socket, target] of dials) if (hostIds.includes(target)) stalled.add(socket);
}
/** The open lines to these computers stand still with all they are given, and go on in order once called back. */
export function pauseDials(hostIds: readonly string[]): () => void {
  const paused = [...dials].flatMap(([socket, target]) => (hostIds.includes(target) ? [socket] : []));
  for (const socket of paused) kept.set(socket, []);
  return () => {
    for (const socket of paused) {
      const queue = kept.get(socket) ?? [];
      kept.delete(socket);
      for (const write of queue) write();
    }
  };
}
export const dialsTo = (hostIds: readonly string[]): number =>
  [...dials.values()].filter((target) => hostIds.includes(target)).length;

let count = 0;
const taken = { pages: 0, hosts: 0 };
/** Passes one connection on, with an address of its own as the edge names it: the relay counts by address. */
function serve(near: Socket, port: number): void {
  count += 1;
  const last = `${(count >> 8) & 255}.${count & 255}`;
  const far = connect(port, "127.0.0.1");
  let head: Buffer | undefined = Buffer.alloc(0);
  let wait = 0;
  const later = (to: Socket, bytes: Buffer): void => {
    setTimeout(() => {
      if (to.destroyed || stalled.has(near)) return;
      const queue = kept.get(near);
      if (queue === undefined) to.write(bytes);
      else queue.push(() => to.destroyed || to.write(bytes));
    }, wait);
  };
  near.on("data", (bytes: Buffer) => {
    if (head === undefined) return later(far, bytes);
    head = Buffer.concat([head, bytes]);
    if (!head.includes("\r\n\r\n")) return;
    const text = head.toString("latin1");
    const at = text.indexOf("\r\n") + 2;
    const target = /^GET \/v1\/client\/([^?\s]+)/.exec(text)?.[1];
    // Only a page names its origin. Its own line goes too when both lines are to break.
    const ofPage = /\r\norigin:/i.test(text);
    if (ofPage && target !== undefined) {
      if (pagesShut) return void near.destroy();
      pages.add(near);
      near.once("close", () => pages.delete(near));
    }
    if (target !== undefined && (!ofPage || process.env["BOTH"] === "1")) {
      if (blocked.has(target)) return void near.destroy();
      dials.set(near, target);
      near.once("close", () => dials.delete(near));
    }
    const page = target !== undefined;
    taken[page ? "pages" : "hosts"] += 1;
    head = undefined;
    wait = page ? DELAY_MS : 0;
    later(
      far,
      Buffer.from(
        `${text.slice(0, at)}CF-Connecting-IP: ${page ? "198.18" : "198.51"}.${last}\r\n${text.slice(at)}`,
        "latin1",
      ),
    );
  });
  far.on("data", (bytes: Buffer) => later(near, bytes));
  const end = (): void => {
    setTimeout(() => {
      near.destroy();
      far.destroy();
    }, wait + 20);
  };
  for (const socket of [near, far]) {
    socket.setNoDelay(true);
    socket.on("close", end);
    socket.on("error", end);
  }
}

interface Running {
  readonly port: number;
  readonly ended: () => boolean;
  readonly stop: () => void;
}

/** The tests' own stand-in, in this program: public, and without the real one's credit and limits. */
function standIn(): Running {
  const relay = new FakeRelay();
  return { port: Number(new URL(relay.url).port), ended: () => false, stop: () => undefined };
}

async function wrangler(dir: string, folder: string, log: string): Promise<Running> {
  const port = await freePort();
  const home = join(folder, "home");
  mkdirSync(home);
  const output = openSync(log, "a");
  const child = spawn(
    "node",
    [
      join(dir, "node_modules", "wrangler", "bin", "wrangler.js"),
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      "0",
      "--upstream-protocol",
      "https",
      "--persist-to",
      join(folder, "state"),
    ],
    {
      cwd: dir,
      env: { ...process.env, HOME: home, USERPROFILE: home, CI: "1", WRANGLER_SEND_METRICS: "false" },
      stdio: ["ignore", output, output],
    },
  );
  closeSync(output);
  return { port, ended: () => child.exitCode !== null, stop: () => endProcesses(treeOf(child.pid)) };
}

/** Starts the relay from the checkout `dir`, or without one the stand-in, and leaves the certificate in this program's environment for the hosts it starts. */
export async function startLocalRelay(dir: string, name: string): Promise<LocalRelay> {
  const folder = mkdtempSync(join(tmpdir(), "relay-"));
  const [key, cert, log] = ["key.pem", "cert.pem", "relay.log"].map((file) => join(folder, file)) as [
    string,
    string,
    string,
  ];
  // Every openssl reads the same few lines: their built-in settings differ in what they add.
  writeFileSync(
    join(folder, "cert.cnf"),
    `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=${name}\n[v3]\nsubjectAltName=DNS:${name}\nbasicConstraints=critical,CA:TRUE\n`,
  );
  // Names only, run inside the folder: Windows' openssl comes with Git and may not read a Windows path.
  const files = ["-keyout", "key.pem", "-out", "cert.pem", "-config", "cert.cnf"];
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", ...files], {
    cwd: folder,
    encoding: "utf8",
  });
  if (made.status !== 0) throw new Error(`no certificate: ${made.stderr}`);
  process.env["NODE_EXTRA_CA_CERTS"] = cert;
  const spki = new X509Certificate(readFileSync(cert)).publicKey.export({ type: "spki", format: "der" });
  process.env["RELAY_KEY"] = createHash("sha256").update(spki).digest("base64");

  const { port, ended, stop } = dir === "" ? standIn() : await wrangler(dir, folder, log);
  const servers = PORTS.map(() =>
    createServer({ key: readFileSync(key), cert: readFileSync(cert), ALPNProtocols: ["http/1.1"] }, (near) =>
      serve(near, port),
    ),
  );
  const end = (): void => {
    stop();
    for (const server of servers) server.close();
    // Said, not thrown: Windows may still hold a file, and what the runs found is not lost for that.
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch (error) {
      console.log(`the relay's folder is still there: ${String(error)}`);
    }
  };
  try {
    await until("the relay's first answer", 120_000, async () => {
      if (ended()) throw new Error("the relay ended before it answered");
      // The stand-in answers any plain request with a refusal, and that is an answer too.
      return fetch(`http://127.0.0.1:${port}/healthz`).then(
        ({ ok }) => ok || dir === "",
        () => false,
      );
    });
    const near = await Promise.all(servers.map(listening));
    return { ports: new Map(PORTS.map((hosted, at) => [hosted, near[at] ?? 0])), taken: () => taken, end };
  } catch (error) {
    // Its own words, never its source: this log is public and the relay is not.
    for (const said of (existsSync(log) ? readFileSync(log, "utf8") : "")
      .split("\n")
      .filter((row) => /error/i.test(row))
      .slice(0, 5))
      console.log(`relay: ${said.slice(0, 200)}`);
    end();
    throw error;
  }
}
