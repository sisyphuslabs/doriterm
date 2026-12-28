import { asksIn, ASKS_DOC } from "../../src/ask-person-doc.ts";
import { hasCode } from "../../src/errors.ts";
import { count, list, rawOf } from "../../src/json.ts";
import type { Rpc } from "../../src/rpc.ts";
import { docsCore } from "./docs-core.ts";
import { scriptedEvents } from "./scripted-events.ts";

export type Told =
  | { readonly kind: "won" }
  | { readonly kind: "answered"; readonly choice: string; readonly device: string | undefined }
  | { readonly kind: "withdrawn" };

/** One device of the person: a card holds the round it showed, and a press writes its answer by the document's rules. */
export const askWindow = (rpc: Rpc, device: string) => ({
  show: async (key: string) => {
    const read = rawOf(await rpc("doc.get", { name: ASKS_DOC }));
    const card = asksIn(rawOf(read["value"])).find((ask) => ask.key === key);
    if (card === undefined) throw new Error(`no card ${key}`);
    /** `beforeWrite` runs once, between the first read of the document and the write. */
    const press = async (choice: string, beforeWrite?: () => Promise<unknown>): Promise<Told> => {
      const reply = rawOf(await rpc("doc.get", { name: ASKS_DOC }));
      const value = rawOf(reply["value"]);
      const now = asksIn(value).find((ask) => ask.id === card.id);
      if (now === undefined || now.state === "withdrawn") return { kind: "withdrawn" };
      if (now.state === "answered")
        return { kind: "answered", choice: now.choice, device: now.device };
      await beforeWrite?.();
      const answer = { choice, device, client: device, at: 2 };
      const asks = list(value, "asks").map((each) =>
        rawOf(each)["id"] === card.id ? { ...rawOf(each), answer } : each,
      );
      const version = count(reply, "version");
      try {
        await rpc("doc.set", { name: ASKS_DOC, version, value: { ...value, asks } });
        return { kind: "won" };
      } catch (error) {
        if (!hasCode(error, "conflict")) throw error;
        return press(choice);
      }
    };
    return { press };
  },
});

/** A core whose document writes reach its event stream, as hc's do. */
export const askCore = () => {
  const docs = docsCore({ spaces: [] });
  const events = scriptedEvents();
  const looked = Promise.withResolvers<void>();
  const rpc: Rpc = async (method, params = {}) => {
    const reply = await docs.rpc(method, params);
    if (method === "doc.set" && events.live() > 0) {
      const data = { name: params["name"], version: rawOf(reply)["version"] };
      events.push({ kind: "event", value: { type: "doc", data } });
    }
    if (method === "doc.get" && events.live() > 0) looked.resolve();
    return reply;
  };
  return {
    rpc,
    events,
    /** Resolves once a wait has subscribed and read the document: what changes now, it hears. */
    looked: looked.promise,
    /** Writes that reach no event stream, as in a gap. */
    unheard: docs.rpc,
  };
};
