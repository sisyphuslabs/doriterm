import { CloseCode } from "@doriface/crypto";
import { AcceptRefused, type EventsSubscribeParams, HcRpcError, type HcMethod, messageOf } from "@doriface/protocol";
import type { McpAudit } from "../audit/mcp-audit.ts";
import type { PushLink } from "../push/push-stream.ts";
import { FileToolRefused } from "./file-tools.ts";
import { questionsRefusal } from "./questions-refusal.ts";
import { type CliResult, fitReply, type RunHcCli } from "./hc-cli.ts";
import { drawPause, keyByKey, runLooked } from "./key-by-key.ts";
import { type MeshToolDeps, MeshToolRefused } from "./mesh-tools.ts";
import { endedBy, type PlanContext, planCall, scopesFor, typesInto } from "./one-tool.ts";
import { elsewhere, shownFeed, shownTo } from "./this-machine.ts";
import { acceptOver } from "../accept-prompt.ts";
import { asksPerson, parentAsksPerson } from "../person-only.ts";
import { DEFAULT_SCOPES, type Scope } from "../state/scopes.ts";
import { OWNERS_DOCUMENT, ownersDocument } from "./owner-documents.ts";
import {
  ended,
  type Every,
  type HcFeed,
  readResourceUri,
  realEvery,
  serveListen,
  serveStream,
  terminalUri,
} from "./subscriptions.ts";
import type { SkillFile } from "../skill/bundle-macro.ts";
import { type Id, MAX_MCP_LINE, type McpLine, readMcpLine, rpcError, skillResources, toolResult } from "./lines.ts";
import { needsScope } from "./needs-scope.ts";

const encoder = new TextEncoder();

/** What the MCP server needs of a herdr-core connection; an HcConnection is one. */
export interface HcCaller {
  callByName(method: HcMethod, params: object, options: { readonly signal: AbortSignal }): Promise<unknown>;
  subscribe(
    filter: EventsSubscribeParams,
    options: { readonly signal: AbortSignal },
  ): Promise<HcFeed & SubscriptionEnd>;
  onClose(listener: (error: Error | undefined) => void): unknown;
  close(): void;
}

/** How a feed reports that it ended; "detached" is this side closing it. */
interface SubscriptionEnd {
  onClose(listener: (close: { readonly reason: string }) => void): unknown;
}

export interface McpServeDeps {
  /** Starts a repeating heartbeat; tests beat by hand. */
  readonly every?: Every | undefined;
  readonly hostVersion: string;
  /** Opens this session's own connection to the core, on its first tool call. */
  readonly openHc?: (() => Promise<HcCaller>) | undefined;
  /** The running host's mesh and devices; a host without stored state has none. */
  readonly mesh?: MeshToolDeps | undefined;
  /** Runs an hc CLI command on this host's core; without it, hc commands are refused. */
  readonly runHc?: RunHcCli | undefined;
  /** Waits for a program to draw what a key did; a test passes its own. */
  readonly drawPause?: (() => Promise<void>) | undefined;
  /** Where file paths resolve and which state they must not reach. */
  readonly plan?: PlanContext | undefined;
  /** The Doriterm skill this host carries: served as resources and a prompt, and answered by ["skill"]. */
  readonly skill?: readonly SkillFile[] | undefined;
  /** The scopes this session holds now, asked on every call; {@link DEFAULT_SCOPES} without it. */
  readonly scopes?: (() => readonly Scope[]) | undefined;
  /**
   * Hears each call that was not allowed: the scope it needs, a person where one is asked, or undefined for one no session
   * may make.
   */
  readonly refused?: ((needs: Scope | "a person" | undefined) => void) | undefined;
  /** Hears each tool call this session is asked to run, before it is planned: counted, never read. */
  readonly called?: (() => void) | undefined;
  /** Records each tool call in the host's audit log (#2509): its first words and how it ended, never its stdin. */
  readonly audit?: McpAudit | undefined;
}

const NO_PLAN: PlanContext = { stateDirs: [], home: "/", cwd: "/" };
export const MAX_ACTIVE_CALLS = 128;

/** One LF-delimited JSON-RPC message at a time; tool calls run concurrently and each reply is one whole line. */
export function serveMcpLines(link: PushLink, deps: McpServeDeps): void {
  let pending: Uint8Array | undefined;
  let length = 0;
  let closed = false;
  let dying = false;
  let hc: Promise<HcCaller> | undefined;
  const calls = new Map<Id, AbortController>();
  const close = (code: number, reason: string): void => {
    if (closed) return;
    closed = true;
    link.close(code, reason);
  };
  const send = (reply: object): void => {
    if (closed) return;
    const output = encoder.encode(`${JSON.stringify(reply)}\n`);
    if (output.length > MAX_MCP_LINE) return close(CloseCode.CryptoFailure, "an MCP reply is too long");
    link.send(output);
  };
  // The pipe to the core died: calls in flight answer "unavailable", then the session ends so the client reconnects.
  const settleDying = (): void => {
    if (dying && calls.size === 0) close(1011, "the connection to the core closed");
  };
  const openHc = (): Promise<HcCaller> => {
    if (deps.openHc === undefined) return Promise.reject(new Error("this host serves no MCP tools"));
    hc ??= deps.openHc().then(
      (connection) => {
        connection.onClose(() => {
          dying = !closed;
          settleDying();
        });
        if (closed) connection.close();
        return connection;
      },
      (error: unknown) => {
        hc = undefined;
        throw error;
      },
    );
    return hc;
  };
  const holds = (scope: Scope): boolean => (deps.scopes?.() ?? DEFAULT_SCOPES).includes(scope);
  /** Why this session may not do what needs `scopes`, told to the host's log too; undefined when it may. */
  const refusalOf = (scopes: readonly Scope[]): string | undefined => {
    const missing = scopes.filter((scope) => !holds(scope));
    if (missing.length === 0) return undefined;
    for (const scope of missing) deps.refused?.(scope);
    return needsScope(missing, deps.scopes?.() ?? DEFAULT_SCOPES);
  };
  // The one tool: the plan decides what runs and which scope it needs before anything is opened.
  const runOne = async (line: Extract<McpLine, { kind: "one" }>): Promise<void> => {
    deps.called?.();
    const abort = new AbortController();
    calls.set(line.id, abort);
    const audited = deps.audit?.(line.args);
    const answer = (value: unknown, isError: boolean): void => {
      audited?.({ value, isError });
      send({ jsonrpc: "2.0", id: line.id, result: toolResult(value, isError) });
    };
    try {
      const plan = planCall(line.args, deps.plan ?? NO_PLAN);
      if (plan.kind === "refused") {
        deps.refused?.(undefined);
        return answer({ kind: "refused", message: plan.message }, true);
      }
      const refusal = refusalOf(scopesFor(line.args, plan));
      if (refusal !== undefined) return answer({ kind: "refused", message: refusal }, true);
      const held = deps.scopes?.() ?? DEFAULT_SCOPES;
      if (plan.kind === "rpc" && ownersDocument(plan.method, plan.args)) {
        return answer({ kind: "refused", message: questionsRefusal(plan.args) ?? OWNERS_DOCUMENT }, true);
      }
      if (plan.kind === "skill") {
        const text = deps.skill?.find((file) => file.path === "SKILL.md")?.text ?? "";
        return answer({ exitCode: 0, stdout: text, stderr: "" }, false);
      }
      if (plan.kind === "mesh") {
        if (deps.mesh === undefined) throw new Error("this host keeps no state, so it has no mesh or devices");
        return answer(await plan.tool.run(plan.args, deps.mesh), false);
      }
      if (plan.kind === "hc") {
        if (deps.runHc === undefined) throw new Error("this host runs no hc commands");
        const typed = typesInto(plan.argv);
        if (typed === "unclear") {
          deps.refused?.(undefined);
          return answer(
            { kind: "refused", message: `${plan.argv[0]} takes one terminal first, then what to type` },
            true,
          );
        }
        const ending = endedBy(plan.argv);
        const { runHc } = deps;
        const signal = abort.signal;
        const options = { stdin: line.stdin, timeoutMs: line.timeoutMs, signal };
        const run = (argv: readonly string[]) => runHc(argv, options);
        let ran: CliResult;
        if (typed === undefined && ending === undefined) ran = await run(plan.argv);
        else {
          const connection = await openHc();
          const call = (method: HcMethod, params: object) => connection.callByName(method, params, { signal });
          const isAsked = async (): Promise<boolean> =>
            (typed !== undefined && (await asksPerson(call, typed.terminal))) ||
            (ending !== undefined && (await parentAsksPerson(call, ending)));
          const looked = await runLooked(keyByKey(plan.argv), { isAsked, run, pause: deps.drawPause ?? drawPause });
          if ("refused" in looked) {
            deps.refused?.("a person");
            return answer(looked.refused, true);
          }
          ({ ran } = looked);
        }
        const result = fitReply(shownTo(held, plan.argv, ran));
        if (abort.signal.aborted) return;
        return answer(result, result.exitCode !== 0);
      }
      const connection = await openHc();
      const signal = abort.signal;
      if (plan.kind === "accept") {
        const call = (method: HcMethod, params: object) => connection.callByName(method, params, { signal });
        return answer(await acceptOver(call, plan.terminal, plan.acceptance, deps.drawPause), false);
      }
      const value =
        plan.kind === "file"
          ? await plan.tool.run(plan.args, (params) => connection.callByName("machine.exec", params, { signal }))
          : await connection.callByName(plan.method, plan.args, { signal });
      answer(value, false);
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error instanceof AcceptRefused) {
        if (error.code === "person_only") deps.refused?.("a person");
        return answer({ kind: error.code, message: error.message }, true);
      }
      const failure =
        error instanceof HcRpcError
          ? { kind: error.kind, message: error.message }
          : error instanceof FileToolRefused || error instanceof MeshToolRefused
            ? { kind: "refused", message: error.message }
            : { kind: "unavailable", message: messageOf(error) };
      answer(failure, true);
    } finally {
      audited?.(undefined);
      if (calls.get(line.id) === abort) calls.delete(line.id);
      settleDying();
    }
  };
  const readResource = async (line: Extract<McpLine, { kind: "resources" | "read" }>): Promise<void> => {
    const abort = new AbortController();
    calls.set(line.id, abort);
    try {
      const connection = await openHc();
      const signal = abort.signal;
      if (line.kind === "resources") {
        const listed = await connection.callByName("terminal.list", {}, { signal });
        const terminals = Reflect.get(Object(listed), "terminals");
        const resources = (Array.isArray(terminals) ? terminals : []).flatMap((terminal: unknown) => {
          const address = Reflect.get(Object(terminal), "address");
          if (typeof address !== "string" || (elsewhere(address) && !holds("machines"))) return [];
          const name = Reflect.get(Object(terminal), "name");
          return [
            {
              uri: terminalUri(address),
              name: typeof name === "string" && name !== "" ? name : address,
              mimeType: "text/plain",
            },
          ];
        });
        send({
          jsonrpc: "2.0",
          id: line.id,
          result: {
            resultType: "complete",
            resources: [...skillResources(deps.skill ?? []), ...resources],
            ttlMs: 0,
            cacheScope: "private",
          },
        });
        return;
      }
      const refusal = refusalOf(elsewhere(line.address) ? ["read", "machines"] : ["read"]);
      if (refusal !== undefined) return send(rpcError(line.id, -32602, refusal));
      const read = await connection.callByName("terminal.read", { terminal: line.address }, { signal });
      const text = Reflect.get(Object(read), "text");
      const contents = [{ uri: line.uri, mimeType: "text/plain", text: typeof text === "string" ? text : "" }];
      send({
        jsonrpc: "2.0",
        id: line.id,
        result: { resultType: "complete", contents, ttlMs: 0, cacheScope: "private" },
      });
    } catch (error) {
      if (abort.signal.aborted) return;
      const notFound = error instanceof HcRpcError && error.kind === "not_found";
      const message = messageOf(error);
      send(rpcError(line.id, notFound ? -32602 : -32603, notFound ? "Resource not found" : message));
    } finally {
      if (calls.get(line.id) === abort) calls.delete(line.id);
      settleDying();
    }
  };
  // One events.subscribe per subscription, on this session's core connection. Cancelling it, or the session ending,
  // closes the feed; the core closing it ends the subscription with its empty final response.
  const subscribe = async (line: Extract<McpLine, { kind: "listen" | "stream" }>): Promise<void> => {
    const abort = new AbortController();
    calls.set(line.id, abort);
    let stopBeat: (() => void) | undefined;
    try {
      const filter = line.kind === "stream" ? line.request.filter : {};
      const narrowed = [filter.terminal, filter.children_of].some((address) => elsewhere(address ?? ""));
      const refusal = narrowed ? refusalOf(["machines"]) : undefined;
      if (refusal !== undefined) return send(rpcError(line.id, -32602, refusal));
      const connection = await openHc();
      const feed = await connection.subscribe(filter, { signal: abort.signal });
      if (abort.signal.aborted) return feed.close();
      const finished = Promise.withResolvers<string>();
      feed.onClose((info) => finished.resolve(info.reason));
      abort.signal.addEventListener("abort", () => feed.close(), { once: true });
      const all = (): boolean => holds("machines");
      const shown = shownFeed(holds, feed);
      if (line.kind === "listen") {
        const uris = line.filter.uris.filter((uri) => all() || !elsewhere(readResourceUri(uri) ?? ""));
        serveListen(line.id, { ...line.filter, uris }, shown, send);
      } else stopBeat = serveStream(line.id, line.request, shown, send, deps.every ?? realEvery);
      if ((await finished.promise) !== "detached") send(ended(line.id));
    } catch (error) {
      if (abort.signal.aborted) return;
      const message = messageOf(error);
      send(rpcError(line.id, -32603, message));
    } finally {
      stopBeat?.();
      if (calls.get(line.id) === abort) calls.delete(line.id);
      settleDying();
    }
  };
  const admit = (id: Id): boolean => {
    if (calls.has(id)) {
      send(rpcError(id, -32600, "Request id is in use"));
      return false;
    }
    if (calls.size >= MAX_ACTIVE_CALLS) {
      send(rpcError(id, -32000, "Too many concurrent MCP requests"));
      return false;
    }
    return true;
  };
  link.onClose(() => {
    closed = true;
    for (const abort of calls.values()) abort.abort();
    void hc?.then(
      (connection) => connection.close(),
      () => undefined,
    );
  });
  link.onData((bytes) => {
    for (let start = 0; start < bytes.length;) {
      if (closed) return;
      const lf = bytes.indexOf(10, start);
      const part = bytes.subarray(start, lf === -1 ? bytes.length : lf);
      if (length + part.length >= MAX_MCP_LINE) return close(CloseCode.CryptoFailure, "an MCP line is too long");
      if (lf === -1 || length > 0) {
        pending ??= new Uint8Array(MAX_MCP_LINE - 1);
        pending.set(part, length);
        length += part.length;
      }
      if (lf === -1) return;
      const bytesOfLine = length > 0 ? (pending?.subarray(0, length) ?? part) : part;
      length = 0;
      start = lf + 1;
      let line: McpLine;
      try {
        line = readMcpLine(bytesOfLine, deps.hostVersion, deps.skill);
      } catch {
        return close(CloseCode.CryptoFailure, "an MCP line is not a UTF-8 JSON object");
      }
      if (line.kind === "reply") send(line.reply);
      else if (line.kind === "cancel") {
        const key = line.requestId;
        if (typeof key === "string" || typeof key === "number") calls.get(key)?.abort();
      } else if (line.kind === "one") {
        if (admit(line.id)) void runOne(line);
      } else if (line.kind === "resources" || line.kind === "read") {
        if (admit(line.id)) void readResource(line);
      } else if (line.kind === "listen" || line.kind === "stream") {
        if (admit(line.id)) void subscribe(line);
      }
    }
  });
}
