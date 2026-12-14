import { isJsonObject, type JsonObject } from "@doriface/protocol";
import { type Id, rpcError } from "../mcp/lines.ts";
import { SUBSCRIPTION_ID } from "../mcp/subscriptions.ts";
import type { Dialed } from "./dial.ts";
import type { Destination } from "./mcp-roster.ts";
import { encodeLine, frames, route } from "./mcp-route.ts";
import type { Output } from "./pipe.ts";

type Session = {
  secure: Pick<Dialed["secure"], "onClose" | "onData" | "close" | "send">;
  held: Pick<Dialed["held"], "hold">;
  link: Pick<Dialed["link"], "drained">;
};
type Open = (machine: Destination, signal: AbortSignal) => Promise<Session>;
interface Channel {
  readonly target: Destination;
  readonly controller: AbortController;
  session?: Session;
  ready: Promise<void>;
}
interface Request {
  readonly channel: Channel;
  sent: boolean;
  readonly uri: string | undefined;
}

/** Each machine owns its dial, send queue and pending calls. A disconnect never tears down stdio. */
export function mcpRouter(machines: readonly Destination[], defaultId: string, open: Open, output: Output) {
  const channels = new Map<string, Channel>();
  const pending = new Map<Id, Request>();
  const emit = (reply: object, session?: Session) => {
    if (!output.write(encodeLine(reply))) session?.held.hold(output.drained());
  };
  const drop = (channel: Channel) => {
    const { hostId } = channel.target;
    if (channels.get(hostId) !== channel) return;
    channels.delete(hostId);
    channel.controller.abort();
    channel.session?.secure.close();
    for (const [id, request] of pending) {
      if (request.channel !== channel) continue;
      pending.delete(id);
      emit(
        rpcError(
          id,
          -32001,
          request.sent
            ? "Machine disconnected. Outcome unknown. Check before retrying."
            : "Cannot reach machine or MCP access refused.",
          { hostId },
        ),
      );
    }
  };
  const receive = (channel: Channel, reply: JsonObject) => {
    if (channels.get(channel.target.hostId) !== channel) return;
    if (reply["jsonrpc"] !== "2.0") return drop(channel);
    if (reply["id"] === undefined) {
      const params = reply["params"];
      const meta = isJsonObject(params) ? params["_meta"] : undefined;
      const id = isJsonObject(meta) ? meta[SUBSCRIPTION_ID] : undefined;
      if ((typeof id === "number" || typeof id === "string") && pending.get(id)?.channel === channel)
        emit(reply, channel.session);
      return;
    }
    const id = reply["id"];
    if (id !== null && typeof id !== "number" && typeof id !== "string") return drop(channel);
    const call = pending.get(id);
    if (call?.channel !== channel) return;
    pending.delete(id);
    const result = reply["result"];
    const uri = call.uri;
    if (uri !== undefined && isJsonObject(result) && Array.isArray(result["contents"])) {
      const contents = result["contents"].map((item: unknown) => (isJsonObject(item) ? { ...item, uri } : item));
      return emit({ ...reply, result: { ...result, contents } }, channel.session);
    }
    emit(reply, channel.session);
  };
  const connect = async (channel: Channel) => {
    const session = await open(channel.target, channel.controller.signal);
    if (channel.controller.signal.aborted) return session.secure.close();
    channel.session = session;
    const accept = frames((reply) => receive(channel, reply));
    session.secure.onClose(() => drop(channel));
    session.secure.onData((bytes) => {
      try {
        accept(bytes);
      } catch {
        drop(channel);
      }
    });
  };
  const input = frames((message) => {
    const request = route(message, machines, defaultId);
    if (request.kind === "local") return emit(request.reply);
    if (request.kind === "ignore") return;
    const { id } = request;
    if (request.kind === "cancel") {
      const call = pending.get(id);
      pending.delete(id);
      if (call?.sent) {
        try {
          call.channel.session?.secure.send(encodeLine(message));
        } catch {
          drop(call.channel);
        }
      }
      return;
    }
    if (pending.has(id)) return emit(rpcError(id, -32600, "Request id is in use"));
    if (pending.size >= 128) return emit(rpcError(id, -32000, "Too many concurrent MCP requests"));
    const { target } = request;
    const channel: Channel = channels.get(target.hostId) ?? {
      target,
      controller: new AbortController(),
      ready: Promise.resolve(),
    };
    if (!channels.has(target.hostId)) {
      channels.set(target.hostId, channel);
      channel.ready = connect(channel);
    }
    const call = { channel, sent: false, uri: request.uri };
    pending.set(id, call);
    channel.ready = channel.ready
      .then(async () => {
        if (pending.get(id) !== call || !channel.session) return;
        call.sent = true;
        channel.session.secure.send(encodeLine(request.message));
        return channel.session.link.drained();
      })
      .catch(() => drop(channel));
  });
  return {
    input,
    update(next: readonly Destination[]) {
      machines = next;
      for (const channel of channels.values()) {
        const old = channel.target;
        const current = next.find((machine) => machine.hostId === old.hostId);
        if (!current || current.relayUrl !== old.relayUrl || !Buffer.from(current.hostKey).equals(old.hostKey))
          drop(channel);
      }
    },
    close: () => {
      pending.clear();
      for (const channel of channels.values()) drop(channel);
    },
  };
}
