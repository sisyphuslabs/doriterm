import type { Socket } from "bun";
import { join } from "node:path";
import type { Timers } from "../../src/events.ts";
import type { HcWhere } from "../../src/hc-socket.ts";
import { onCleanUp, socketDir } from "./scratch.ts";

type Buffered = { text: string };
export type PeerSocket = Socket<Buffered>;

export type FakePeer = {
  readonly path: string;
  readonly request: Promise<string>;
  readonly closed: Promise<void>;
  readonly connections: () => number;
  readonly stop: () => void;
};

export const fakePeer = (
  answer: (socket: PeerSocket, line: string) => void,
  name = "p.sock",
): FakePeer => {
  const path = join(socketDir(), name);
  const request = Promise.withResolvers<string>();
  const closed = Promise.withResolvers<void>();
  const decoder = new TextDecoder();
  let connections = 0;
  const server = Bun.listen<Buffered>({
    unix: path,
    socket: {
      open: (socket) => {
        connections += 1;
        socket.data = { text: "" };
      },
      data: (socket, chunk) => {
        socket.data.text += decoder.decode(chunk, { stream: true });
        for (
          let at = socket.data.text.indexOf("\n");
          at >= 0;
          at = socket.data.text.indexOf("\n")
        ) {
          const line = socket.data.text.slice(0, at);
          socket.data.text = socket.data.text.slice(at + 1);
          request.resolve(line);
          answer(socket, line);
        }
      },
      end: (socket) => {
        closed.resolve();
        socket.end();
      },
      close: () => closed.resolve(),
    },
  });
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    server.stop(true);
  };
  onCleanUp(stop);
  return {
    path,
    request: request.promise,
    closed: closed.promise,
    connections: () => connections,
    stop,
  };
};

export const replyLine = (value: unknown): string => `${JSON.stringify(value)}\n`;

// A place with no hc config and no environment, so a test never reads the developer's own.
export const noConfig: HcWhere = {
  env: {},
  home: "/nonexistent-home",
  uid: undefined,
  exists: () => false,
  read: () => undefined,
};

type Armed = { readonly fire: () => void; readonly ms: number; live: boolean };

export const virtualTimers = () => {
  const armed: Armed[] = [];
  const timers: Timers = {
    start: (fire, ms) => {
      const timer: Armed = { fire, ms, live: true };
      armed.push(timer);
      return () => {
        timer.live = false;
      };
    },
  };
  const live = (): readonly Armed[] => armed.filter((timer) => timer.live);
  const fire = (): void => {
    for (const timer of live()) {
      timer.live = false;
      timer.fire();
    }
  };
  return { timers, live, fire, started: () => armed.length };
};
