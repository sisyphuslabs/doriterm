import {
  type Acceptance,
  type AcceptCore,
  acceptPrompt,
  approvalClock,
  isConflict,
  isJsonObject,
  type JsonValue,
} from "@doriface/protocol";
import { type CoreCall, lookOver } from "./person-only.ts";

const WHO = { by: "an agent", client: crypto.randomUUID() };
/** One for the process: how long it has seen another client's claim counts over all its calls. */
const clock = approvalClock();

/** The calls of an accept on this host's core. For a terminal of another machine the mark goes along: its host judges it. */
const coreOver = (call: CoreCall): AcceptCore => {
  const type = async (method: "terminal.keys" | "terminal.send", terminal: string, what: object, accept: object) =>
    void (await call(method, { terminal, ...what, ...(terminal.includes("/") ? { accept } : {}) }));
  return {
    ...lookOver(call),
    keys: (terminal, keys, mark) => type("terminal.keys", terminal, { keys }, mark),
    send: (terminal, text, mark) => type("terminal.send", terminal, { text, force: true }, mark),
    doc: async (name, on) => {
      const doc = (await call("doc.get", { name, on })) as JsonValue;
      if (!isJsonObject(doc) || typeof doc["version"] !== "number")
        throw new Error(`the core gave no document ${name}`);
      return { value: doc["value"] ?? null, version: doc["version"] };
    },
    setDoc: async (name, on, value, version) => {
      try {
        await call("doc.set", { name, on, value, version });
        return "ok";
      } catch (error) {
        if (isConflict(error)) return "conflict";
        throw error;
      }
    },
  };
};

/** Accepts the prompt of a terminal an agent opened by its option's label. Throws `AcceptRefused`, or what the core says. */
export const acceptOver = (
  call: CoreCall,
  terminal: string,
  acceptance: Acceptance,
  pause: (() => Promise<void>) | undefined,
): Promise<{ readonly terminal: string; readonly labels: readonly string[] }> =>
  acceptPrompt(coreOver(call), terminal, acceptance, { who: WHO, clock, pause });
