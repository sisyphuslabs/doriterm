import { existsSync, mkdirSync, watch } from "node:fs";
import { join } from "node:path";
import { isRaw, parseJson, type Raw } from "../../src/json.ts";
import type { PtyRequest } from "../../endpoint/pty/protocol.ts";
import { COMMAND_STATES } from "../../endpoint/pty/lifecycle.ts";
import { ptyPaths, type Roots } from "../../endpoint/pty/paths.ts";
import { realClock } from "../../endpoint/clock.ts";
import { recorderDial } from "../../endpoint/terminal-ops-dial.ts";
import { SOCKETS_ENV, STATE_FOLDER } from "../../src/bunshin/wire.ts";
import { scratchDir, socketDir, startGroup } from "./scratch.ts";

const RUN = join(import.meta.dir, "pty-run.ts");
const BOUND_MS = 8_000;

const bounded = <T>(what: string, work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what}: no answer in ${BOUND_MS} ms`)), BOUND_MS);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
};

export const ask = (socket: string, request: PtyRequest): Promise<Raw> =>
  bounded(
    `pty ${request.kind}`,
    new Promise<Raw>((resolve, reject) => {
      let pending = "";
      Bun.connect({
        unix: socket,
        socket: {
          open: (conn) => {
            conn.write(`${JSON.stringify(request)}\n`);
          },
          data: (conn, chunk) => {
            pending += new TextDecoder().decode(chunk);
            const end = pending.indexOf("\n");
            if (end < 0) return;
            const reply = parseJson(pending.slice(0, end));
            if (isRaw(reply)) resolve(reply);
            else reject(new Error(`not a reply: ${pending}`));
            conn.end();
          },
          error: (_conn, error) => reject(error),
          close: () => reject(new Error(`pty ${request.kind}: the recorder closed the connection`)),
        },
      }).catch(reject);
    }),
  );

/** Starts the recorder and resolves once its socket was created, or the recorder already ended. */
export const startRecorder = async (session: string, program: readonly string[]) => {
  const xdg = join(scratchDir(), "xdg");
  const roots: Roots = { state: join(xdg, STATE_FOLDER), sockets: socketDir() };
  const paths = ptyPaths(roots, session);
  mkdirSync(paths.socketsDir, { recursive: true, mode: 0o700 });
  let watcher: ReturnType<typeof watch> | undefined;
  const listening = new Promise<void>((resolve) => {
    watcher = watch(paths.socketsDir, (_event, name) => {
      if (name === `${session}.sock` || existsSync(paths.socket)) resolve();
    });
  });
  const proc = startGroup([process.execPath, RUN, session, "--", ...program], {
    env: { ...process.env, XDG_STATE_HOME: xdg, [SOCKETS_ENV]: roots.sockets },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    await bounded("recorder socket", Promise.race([listening, proc.exited.then(() => {})]));
  } finally {
    watcher?.close();
  }
  return { proc, session, roots, paths };
};

export type Recorder = Awaited<ReturnType<typeof startRecorder>>;

/**
 * Ends a recorder and the program it runs. The program leads its own PTY session, outside the
 * recorder's process group, so it is ended through the socket. Nothing listening there, read as
 * the endpoint's own dial reads it, means the program has ended and the recorder leaves by itself.
 */
export const stopRecorder = async ({ proc, session, roots }: Recorder): Promise<void> => {
  await recorderDial(roots, realClock, BOUND_MS)(session, { kind: "kill" });
  await proc.exited;
};

export const readUntil = async (socket: string, marker: string): Promise<string> => {
  let output = "";
  let lastSeq = 0;
  let first = true;
  while (!output.includes(marker)) {
    // A frame without `until` waits for bytes newer than the request, as bunshin's does, so the
    // bytes already recorded are read first with an `until` every state matches.
    const wait = first ? { until: COMMAND_STATES } : { yieldMs: 1_000 };
    first = false;
    const reply = await ask(socket, { kind: "frame", lastSeq, ...wait });
    const result = reply["result"];
    if (reply["ok"] !== true || !isRaw(result)) throw new Error(JSON.stringify(reply));
    output += String(result["output"]);
    lastSeq = Number(result["lastSeq"]);
    if (result["state"] !== "running" && !output.includes(marker)) throw new Error(output);
  }
  return output;
};
