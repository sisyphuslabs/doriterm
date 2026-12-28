import type { Socket } from "bun";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Restart } from "../../src/hc-retry.ts";
import { parseJson, rawOf, text, type Raw } from "../../src/json.ts";
import { replyLine } from "./fake-peer.ts";
import { onCleanUp, socketDir } from "./scratch.ts";

export type Asked = { readonly method: string; readonly params: Raw };
/** What the core does with a request: answer it, or go down with it unanswered. */
export type Act = { readonly result: unknown } | { readonly error: string } | "dies";

/** A core (or host) on one socket path that a test takes down and brings up; down, its file is gone. */
export const restartingCore = (path = join(socketDir(), "herdr-core", "default.sock")) => {
  mkdirSync(dirname(path), { recursive: true });
  const asked: Asked[] = [];
  let server: { stop: (force: boolean) => void } | undefined;
  const down = (): void => {
    server?.stop(true);
    server = undefined;
  };
  const replyTo = (act: Exclude<Act, "dies">): Raw =>
    "error" in act
      ? {
          jsonrpc: "2.0",
          id: 1,
          ok: false,
          error: { code: -32000, message: act.error, data: { kind: act.error } },
        }
      : { jsonrpc: "2.0", id: 1, ok: true, result: act.result };
  const up = (act: (asked: Asked) => Act): void => {
    server = Bun.listen({
      unix: path,
      socket: {
        data: (socket: Socket, chunk) => {
          const line = rawOf(parseJson(chunk.toString()));
          const request = {
            method: text(line, "method") ?? text(line, "op") ?? "",
            params: rawOf(line["params"]),
          };
          asked.push(request);
          const does = act(request);
          if (does === "dies") down();
          else socket.write(replyLine(replyTo(does)));
        },
      },
    });
  };
  onCleanUp(down);
  return { path, asked, up, down };
};

/** Time that passes only in pauses: `during` runs in each one, numbered from 1, before it ends. */
export const pausingClock = (waitMs: number, during: (pause: number) => void = () => {}) => {
  const pauses: number[] = [];
  let now = 0;
  const restart: Restart = {
    waitMs,
    now: () => now,
    schedule: (ms, fire) => {
      let live = true;
      pauses.push(ms);
      now += ms;
      during(pauses.length);
      queueMicrotask(() => {
        if (live) fire();
      });
      return () => {
        live = false;
      };
    },
  };
  return { restart, pauses, pass: (ms: number) => (now += ms) };
};
