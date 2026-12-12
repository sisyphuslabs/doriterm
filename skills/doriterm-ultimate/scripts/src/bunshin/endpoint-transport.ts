import { hasCode } from "../errors.ts";
import { parseJson } from "../json.ts";
import { install, SDK_ROOT, type Placement } from "./endpoint-install.ts";
import { parseEndpointReply } from "./endpoint-reply.ts";
import { HubTransportError } from "./errors.ts";
import type { Schedule } from "./fanout.ts";
import { HC_EXEC_CAP_SECONDS, onOf, quote, type Remote } from "./remote.ts";
import {
  ENDPOINT_FOLDER,
  RESTART_EXIT_CODE,
  WORKER_LABEL,
  WORKER_TERMINAL,
  type EndpointReply,
  type EndpointRequest,
} from "./wire.ts";

export type EndpointTransport = (
  request: EndpointRequest,
  signal?: AbortSignal,
) => Promise<EndpointReply>;
/** Builds the transport to one machine; tests pass one that answers in memory. */
export type TransportFactory = (remote: Remote, machineId: string) => EndpointTransport;

export type TransportOptions = {
  readonly schedule: Schedule;
  /** The SDK folder whose tree is installed; this one by default. */
  readonly root?: string;
};

const EXEC_MARGIN_SECONDS = 30;
const PLAIN_EXEC_SECONDS = 60;
const FIRST_RETRY_MS = 100;
const LAST_RETRY_MS = 2_000;
const RETRIES = 8;

const lastLine = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .at(-1) ?? "";

const requestIdOf = (request: EndpointRequest): string =>
  "requestId" in request ? request.requestId : "";

const execSeconds = (request: EndpointRequest): number =>
  "waitMs" in request
    ? Math.min(Math.ceil(request.waitMs / 1000) + EXEC_MARGIN_SECONDS, HC_EXEC_CAP_SECONDS)
    : PLAIN_EXEC_SECONDS;

const inDoubleQuotes = (value: string): string => value.replace(/["$`\\]/g, "\\$&");

/** The supervisor loop: the worker leaving with RESTART_EXIT_CODE is started again from `current`. */
export const workerLine = (placement: Placement, machineId: string): string => {
  const state = `${inDoubleQuotes(placement.state)}/${ENDPOINT_FOLDER}`;
  const main = `"${state}/tree/$(cat "${state}/current")/endpoint/main.ts"`;
  return `while :; do ${quote(placement.bun)} ${main} serve --machine-id ${quote(machineId)}; [ $? -eq ${RESTART_EXIT_CODE} ] || break; done`;
};

export const endpointTransport =
  (options: TransportOptions): TransportFactory =>
  (remote, machineId) => {
    let placed: Promise<Placement> | undefined;
    const placement = (): Promise<Placement> => {
      placed ??= install(remote, options.root ?? SDK_ROOT).catch((error: unknown) => {
        placed = undefined;
        throw error;
      });
      return placed;
    };
    const wait = async (ms: number, signal?: AbortSignal): Promise<void> => {
      signal?.throwIfAborted();
      const waiting = Promise.withResolvers<void>();
      const abort = (): void => waiting.reject(signal?.reason);
      const cancel = options.schedule(ms, () => waiting.resolve());
      signal?.addEventListener("abort", abort, { once: true });
      try {
        signal?.throwIfAborted();
        await waiting.promise;
      } finally {
        signal?.removeEventListener("abort", abort);
        cancel();
      }
    };

    const send = async (request: EndpointRequest, signal?: AbortSignal): Promise<EndpointReply> => {
      signal?.throwIfAborted();
      const { bun, tree } = await placement();
      signal?.throwIfAborted();
      const reply = await remote.hc.machine.exec({
        argv: [bun, `${tree}/endpoint/main.ts`, "call"],
        ...onOf(remote),
        input: Buffer.from(`${JSON.stringify(request)}\n`).toString("base64"),
        timeout: execSeconds(request),
      });
      const stdout = Buffer.from(reply.stdout, "base64").toString("utf8");
      const parsed = parseEndpointReply(parseJson(lastLine(stdout)));
      if (parsed !== undefined) return parsed;
      const said = lastLine(Buffer.from(reply.stderr, "base64").toString("utf8"));
      const printed = lastLine(stdout);
      // A call that printed nothing is explained by its stderr; one that printed a line this SDK
      // cannot read is explained by that line.
      const why =
        printed !== ""
          ? `the endpoint printed a reply this SDK cannot read: ${printed.slice(0, 400)}`
          : said !== ""
            ? said
            : `the endpoint printed no reply (exit ${reply.code ?? "by signal"})`;
      throw new HubTransportError("invocation_failed", why, requestIdOf(request));
    };

    const startWorker = async (signal?: AbortSignal): Promise<void> => {
      try {
        signal?.throwIfAborted();
        const location = await placement();
        signal?.throwIfAborted();
        await remote.hc.terminal.run({
          line: workerLine(location, machineId),
          ...onOf(remote),
          name: WORKER_TERMINAL,
          labels: { [WORKER_LABEL]: "worker" },
          no_parent: true,
          no_notify: true,
        });
      } catch (error) {
        // Another client is starting it; its socket answers once it listens.
        if (!hasCode(error, "name_taken")) throw error;
      }
    };

    return async (request, signal) => {
      let reply = await send(request, signal);
      let delay = FIRST_RETRY_MS;
      for (let attempt = 0; attempt < RETRIES; attempt += 1) {
        signal?.throwIfAborted();
        if (reply.ok || reply.error.code !== "worker_down") return reply;
        await startWorker(signal);
        await wait(delay, signal);
        delay = Math.min(delay * 2, LAST_RETRY_MS);
        reply = await send(request, signal);
      }
      return reply;
    };
  };
