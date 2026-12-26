import { randomBytes } from "node:crypto";
import { CdpError, notFound, routeOf } from "./pane-cdp-policy.ts";

/**
 * One agent's CDP session on one browser pane (#3207): the agent sees exactly one target, the pane's page, and page
 * commands go to its own flattened child session on that page only (the routing is in pane-cdp-policy.ts).
 */

/** The slice of Electron's `Debugger` a session uses, attached to the pane's own web contents. */
export interface PaneDebugger {
  sendCommand(method: string, params?: object, sessionId?: string): Promise<unknown>;
  on(event: "message", listener: DebuggerListener): void;
  off(event: "message", listener: DebuggerListener): void;
}

export type DebuggerListener = (
  event: unknown,
  method: string,
  params: Record<string, unknown>,
  sessionId: string,
) => void;

export interface PaneTarget {
  url(): string;
  title(): string;
}

const opaqueId = (): string => randomBytes(16).toString("hex").toUpperCase();

type Emit = (message: Record<string, unknown>) => void;

interface NestedSession {
  readonly real: string;
  readonly parent: string;
}

/**
 * One client connection. Every id it sees (target, session) is made up here, so nothing names a real Electron target;
 * a nested session (an out-of-process frame or a worker auto-attached under the page) is mapped both ways.
 */
export class PaneCdpSession {
  readonly #debugger: PaneDebugger;
  readonly #page: PaneTarget;
  readonly #emit: Emit;
  readonly #targetId = opaqueId();
  readonly #sessions = new Map<string, string>();
  readonly #nested = new Map<string, NestedSession>();
  readonly #listener: DebuggerListener;
  #discover = false;
  #closed = false;

  constructor(pane: PaneDebugger, page: PaneTarget, emit: Emit) {
    this.#debugger = pane;
    this.#page = page;
    this.#emit = emit;
    this.#listener = (_event, method, params, sessionId) => this.#deliver(method, params, sessionId);
    pane.on("message", this.#listener);
  }

  #info(): Record<string, unknown> {
    return {
      targetId: this.#targetId,
      type: "page",
      title: this.#page.title(),
      url: this.#page.url(),
      attached: this.#sessions.size > 0,
      canAccessOpener: false,
      browserContextId: "pane",
    };
  }

  #outward(real: string): string | undefined {
    for (const [outward, inner] of this.#sessions) if (inner === real) return outward;
    return undefined;
  }

  #nestedByReal(real: string): string | undefined {
    for (const [outward, entry] of this.#nested) if (entry.real === real) return outward;
    return undefined;
  }

  #dropDescendants(parent: string): void {
    const queue = [parent];
    while (queue.length > 0) {
      const current = queue.pop();
      for (const [outward, entry] of this.#nested) {
        if (entry.parent !== current) continue;
        this.#nested.delete(outward);
        queue.push(outward);
      }
    }
  }

  #deliver(method: string, params: Record<string, unknown>, real: string): void {
    if (this.#closed) return;
    const page = this.#outward(real);
    const nested = page === undefined ? this.#nestedByReal(real) : undefined;
    const sessionId = page ?? nested;
    if (sessionId === undefined) return;
    // A child's raw messages, wrapped as a string, would carry commands' answers past the allowlist; flat sessions
    // already deliver everything they need.
    if (method === "Target.receivedMessageFromTarget") return;
    if (method === "Target.attachedToTarget" && typeof params["sessionId"] === "string") {
      const outward = opaqueId();
      this.#nested.set(outward, { real: params["sessionId"], parent: sessionId });
      return this.#emit({ method, params: { ...params, sessionId: outward }, sessionId });
    }
    if (method === "Target.detachedFromTarget" && typeof params["sessionId"] === "string") {
      const outward = this.#nestedByReal(params["sessionId"]);
      if (outward === undefined) return;
      this.#nested.delete(outward);
      this.#dropDescendants(outward);
      return this.#emit({ method, params: { ...params, sessionId: outward }, sessionId });
    }
    this.#emit({ method, params, sessionId });
  }

  async #attach(params: Record<string, unknown>): Promise<{ sessionId: string }> {
    if (params["targetId"] !== this.#targetId) throw new CdpError(-32602, "No target with given id found");
    if (params["flatten"] !== true) throw new CdpError(-32602, "Only flatten sessions are supported");
    if (this.#closed) throw new CdpError(-32000, "The CDP session is closed");
    const own = await this.#debugger.sendCommand("Target.getTargetInfo");
    if (this.#closed) throw new CdpError(-32000, "The CDP session is closed");
    const info: unknown = typeof own === "object" && own !== null ? Reflect.get(own, "targetInfo") : undefined;
    const realTarget: unknown = typeof info === "object" && info !== null ? Reflect.get(info, "targetId") : undefined;
    if (typeof realTarget !== "string") throw new CdpError(-32000, "The pane did not report its page");
    const attached = await this.#debugger.sendCommand("Target.attachToTarget", { targetId: realTarget, flatten: true });
    const real: unknown =
      typeof attached === "object" && attached !== null ? Reflect.get(attached, "sessionId") : undefined;
    if (typeof real !== "string") throw new CdpError(-32000, "The pane refused a session");
    if (this.#closed) {
      await this.#debugger.sendCommand("Target.detachFromTarget", { sessionId: real }).catch(() => undefined);
      throw new CdpError(-32000, "The CDP session is closed");
    }
    const sessionId = opaqueId();
    this.#sessions.set(sessionId, real);
    this.#emit({
      method: "Target.attachedToTarget",
      params: { sessionId, targetInfo: this.#info(), waitingForDebugger: false },
    });
    return { sessionId };
  }

  async #detach(sessionId: string): Promise<void> {
    const real = this.#sessions.get(sessionId);
    if (real !== undefined) {
      this.#sessions.delete(sessionId);
      this.#dropDescendants(sessionId);
      await this.#debugger.sendCommand("Target.detachFromTarget", { sessionId: real }).catch(() => undefined);
      if (!this.#closed) {
        this.#emit({ method: "Target.detachedFromTarget", params: { sessionId, targetId: this.#targetId } });
      }
      return;
    }
    const nested = this.#nested.get(sessionId);
    if (nested === undefined) throw new CdpError(-32602, "No session with given id");
    const parentReal = this.#sessions.get(nested.parent) ?? this.#nested.get(nested.parent)?.real;
    this.#nested.delete(sessionId);
    this.#dropDescendants(sessionId);
    await this.#debugger
      .sendCommand("Target.detachFromTarget", { sessionId: nested.real }, parentReal)
      .catch(() => undefined);
    if (!this.#closed) {
      this.#emit({ method: "Target.detachedFromTarget", params: { sessionId }, sessionId: nested.parent });
    }
  }

  async #emulate(method: string, params: Record<string, unknown>, session: string | undefined): Promise<unknown> {
    switch (method) {
      case "Browser.getVersion":
        return { protocolVersion: "1.3", product: "Doriterm/BrowserPane", revision: "", userAgent: "", jsVersion: "" };
      case "Target.setDiscoverTargets":
        this.#discover = params["discover"] === true;
        if (this.#discover) this.#emit({ method: "Target.targetCreated", params: { targetInfo: this.#info() } });
        return {};
      case "Target.getTargets":
        return { targetInfos: [this.#info()] };
      case "Target.getTargetInfo":
        if (params["targetId"] === undefined) {
          return { targetInfo: { targetId: "browser", type: "browser", title: "", url: "", attached: true } };
        }
        if (params["targetId"] !== this.#targetId) throw new CdpError(-32602, "No target with given id found");
        return { targetInfo: this.#info() };
      case "Target.attachToTarget":
        return await this.#attach(params);
      case "Target.detachFromTarget":
        await this.#detach(String(params["sessionId"] ?? ""));
        return {};
      case "Target.activateTarget":
        if (params["targetId"] !== this.#targetId) throw new CdpError(-32602, "No target with given id found");
        return {};
      // The browser-level auto-attach a client turns on finds no new page: the pane is the only one, already listed.
      case "Target.setAutoAttach":
        return {};
      // The pane is the person's: closing it is theirs. For the agent it ends its own session on the page.
      case "Target.closeTarget":
      case "Page.close": {
        const own = session ?? [...this.#sessions.keys()][0];
        if (method === "Target.closeTarget" && params["targetId"] !== this.#targetId) {
          throw new CdpError(-32602, "No target with given id found");
        }
        if (own !== undefined && this.#sessions.has(own)) await this.#detach(own);
        return method === "Target.closeTarget" ? { success: true } : {};
      }
      case "Target.createTarget":
        throw new CdpError(-32000, "A browser pane has one page: navigate it instead");
      default:
        throw notFound(method);
    }
  }

  async handle(message: unknown): Promise<Record<string, unknown>> {
    const raw = typeof message === "object" && message !== null ? message : {};
    const id: unknown = Reflect.get(raw, "id");
    const method: unknown = Reflect.get(raw, "method");
    const given: unknown = Reflect.get(raw, "params");
    const session: unknown = Reflect.get(raw, "sessionId");
    const sessionId = typeof session === "string" ? session : undefined;
    const reply = (body: Record<string, unknown>) => ({
      id,
      ...(sessionId === undefined ? {} : { sessionId }),
      ...body,
    });
    try {
      if (typeof id !== "number" || typeof method !== "string") throw new CdpError(-32600, "Invalid request");
      const params = typeof given === "object" && given !== null ? (given as Record<string, unknown>) : {};
      const real =
        sessionId === undefined ? undefined : (this.#sessions.get(sessionId) ?? this.#nested.get(sessionId)?.real);
      if (sessionId !== undefined && real === undefined) throw new CdpError(-32001, "Session with given id not found.");
      const route = routeOf(method, params, real !== undefined);
      if (route instanceof CdpError) throw route;
      if (route === "emulate") return reply({ result: await this.#emulate(method, params, sessionId) });
      // Non-flat auto-attach would wrap a child's messages in Target.receivedMessageFromTarget.
      const forwarded = method === "Target.setAutoAttach" ? { ...params, flatten: true } : params;
      return reply({ result: (await this.#debugger.sendCommand(method, forwarded, real)) ?? {} });
    } catch (error) {
      const code = error instanceof CdpError ? error.code : -32000;
      return reply({ error: { code, message: error instanceof Error ? error.message : String(error) } });
    }
  }

  /** Ends every session this client opened; the page and other clients are untouched. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#debugger.off("message", this.#listener);
    const reals = [...this.#sessions.values()];
    this.#sessions.clear();
    this.#nested.clear();
    await Promise.allSettled(
      reals.map((real) => this.#debugger.sendCommand("Target.detachFromTarget", { sessionId: real })),
    );
  }
}
