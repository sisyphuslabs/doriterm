import { DoritermError, hasCode } from "../errors.ts";
import { parseJson } from "../json.ts";
import { install, SDK_ROOT, type Placement } from "./endpoint-install.ts";
import { parseEndpointReply } from "./endpoint-reply.ts";
import { HubTransportError } from "./errors.ts";
import { HC_EXEC_CAP_SECONDS, onOf, pathArg, quote, run, type Remote } from "./remote.ts";
import { pauseFor, type Schedule } from "../schedule.ts";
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

// hc's errors for an exec the machine never started. `unavailable` also names a line lost during the
// call, when the command may have run; only the message tells the two apart.
const NEVER_STARTED = ["exec_slots_full", "hc_unreachable", "hc_denied", "machine_unknown"];
const NOT_CONNECTED = /: \S+ is unreachable: /;

const neverStarted = (error: DoritermError): boolean =>
  NEVER_STARTED.includes(error.code) ||
  (error.code === "unavailable" && NOT_CONNECTED.test(error.message));

const mutates = (request: EndpointRequest): boolean =>
  request.kind === "invoke" && request.effect === "mutate";

/** The machine was lost after it may have taken the request, whose result may live on there. */
export const lostAfterSending = (cause: DoritermError, requestId: string): HubTransportError => {
  const error = new HubTransportError("machine_unavailable", cause.message, requestId);
  error.cause = cause;
  return error;
};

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
    // A newer version's worker removes a tree nobody used for a week.
    const isGone = async (main: string, request: EndpointRequest): Promise<boolean> => {
      const looked = await run(remote, `test -e ${pathArg(main)}`).catch((error: unknown) => {
        if (!(error instanceof DoritermError) || !mutates(request)) throw error;
        throw lostAfterSending(error, requestIdOf(request));
      });
      return looked.code === 1;
    };

    const send = async (request: EndpointRequest, signal?: AbortSignal): Promise<EndpointReply> => {
      signal?.throwIfAborted();
      const used = placement();
      const { bun, tree } = await used;
      signal?.throwIfAborted();
      const main = `${tree}/endpoint/main.ts`;
      // Hanging up ends the exec. Only a poll for events may be cut; other requests run to their end.
      const hangUp = request.kind === "events.read" ? signal : undefined;
      const reply = await remote.hc
        .call(
          "machine.exec",
          {
            argv: [bun, main, "call"],
            ...onOf(remote),
            input: Buffer.from(`${JSON.stringify(request)}\n`).toString("base64"),
            timeout: execSeconds(request),
          },
          hangUp,
        )
        .catch((error: unknown) => {
          if (!(error instanceof DoritermError) || !mutates(request) || neverStarted(error))
            throw error;
          throw lostAfterSending(error, requestIdOf(request));
        });
      const stdout = Buffer.from(reply.stdout, "base64").toString("utf8");
      const parsed = parseEndpointReply(parseJson(lastLine(stdout)));
      if (parsed !== undefined) return parsed;
      const said = lastLine(Buffer.from(reply.stderr, "base64").toString("utf8"));
      const printed = lastLine(stdout);
      if (printed === "" && (await isGone(main, request))) {
        // Another call may have placed the tree again already.
        if (placed === used) placed = undefined;
        return { ok: false, error: { code: "worker_down", message: `${tree} is gone` } };
      }
      // A call that printed nothing is explained by its stderr; one that printed a line this SDK
      // cannot read is explained by that line.
      const why =
        printed !== ""
          ? `the endpoint printed a reply this SDK cannot read: ${printed.slice(0, 400)}`
          : said !== ""
            ? said
            : `the endpoint printed no reply (exit ${reply.code ?? "by signal"})`;
      throw new HubTransportError("no_reply", why, requestIdOf(request));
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

    // Asking again is safe: the ledger runs one request id once.
    return async (request, signal) => {
      let lost: EndpointReply | undefined;
      let delay = FIRST_RETRY_MS;
      try {
        for (let attempt = 0; ; attempt += 1) {
          const reply = await send(request, signal);
          signal?.throwIfAborted();
          if (reply.ok) return reply;
          const { code } = reply.error;
          if (code !== "worker_down" && code !== "worker_lost") return reply;
          if (code === "worker_lost") lost = reply;
          if (attempt === RETRIES) return lost ?? reply;
          await startWorker(signal);
          await pauseFor(options.schedule, delay, signal);
          delay = Math.min(delay * 2, LAST_RETRY_MS);
        }
      } catch (error) {
        if (lost === undefined || !mutates(request) || !(error instanceof DoritermError))
          throw error;
        throw lostAfterSending(error, requestIdOf(request));
      }
    };
  };
