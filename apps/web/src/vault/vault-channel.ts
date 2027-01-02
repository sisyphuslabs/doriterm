import { messageOf } from "@doriface/protocol";
import type { KeyholderRequest } from "@doriface/vault";

/** The ends of a Worker's message channel this module uses: the worker itself on the page side, its global inside. */
export interface Port {
  postMessage(message: unknown): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
}

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;

/** The page's first message: the vault key where only the page reaches it (the iOS and Android apps), else none. */
export const startKeyholder = (port: Port, privateKey: Uint8Array | undefined): void =>
  port.postMessage({ start: true, privateKey });

/** The worker side: the key the page started it with, or undefined where the worker loads its own. */
export const startedWith = (port: Port): Promise<Uint8Array | undefined> =>
  new Promise((resolve) => {
    port.addEventListener("message", (event) => {
      if (field(event.data, "start") !== true) return;
      const privateKey = field(event.data, "privateKey");
      resolve(privateKey instanceof Uint8Array ? privateKey : undefined);
    });
  });

/** The page side: each keyholder call is one numbered message, answered by the worker with the same number. */
export function callOver(port: Port): (request: KeyholderRequest) => Promise<unknown> {
  let next = 0;
  const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (cause: Error) => void }>();
  port.addEventListener("message", (event) => {
    const seq = field(event.data, "seq");
    const pending = typeof seq === "number" ? waiting.get(seq) : undefined;
    if (pending === undefined || typeof seq !== "number") return;
    waiting.delete(seq);
    const error = field(event.data, "error");
    if (typeof error === "string") pending.reject(new Error(error));
    else pending.resolve(field(event.data, "value"));
  });
  return (request) =>
    new Promise((resolve, reject) => {
      next += 1;
      waiting.set(next, { resolve, reject });
      port.postMessage({ seq: next, request });
    });
}

/** The worker side: answers every numbered request through `serve`, which holds the keys. */
export function answerOn(port: Port, serve: Promise<(request: unknown) => Promise<unknown>>): void {
  port.addEventListener("message", (event) => {
    const seq = field(event.data, "seq");
    if (typeof seq !== "number") return;
    serve
      .then((answer) => answer(field(event.data, "request")))
      .then(
        (value) => port.postMessage({ seq, value }),
        (cause: unknown) => port.postMessage({ seq, error: messageOf(cause) }),
      );
  });
}
