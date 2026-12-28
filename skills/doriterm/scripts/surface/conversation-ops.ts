// Sending to an agent only while it is in the conversation it was chosen for: hc_terminal_send
// knows the terminal, not what is being talked about in it.
import type { Doriterm, Occupant } from "../sdk.ts";
import { op } from "../vendor/surface/surface.ts";
import { s, type Infer } from "../vendor/surface/schema.ts";

const EXPECT = s.object({
  conversation: s.optional(
    s.string({ description: "The id terminals_conversation gave when you chose it." }),
  ),
  name: s.optional(s.string()),
  labels: s.optional(s.record(s.string())),
  pid: s.optional(s.integer({ description: "The launch pid of its row." })),
});

const occupantOf = ({ conversation, name, labels, pid }: Infer<typeof EXPECT>): Occupant => ({
  ...(conversation === undefined ? {} : { conversation }),
  ...(name === undefined ? {} : { name }),
  ...(labels === undefined ? {} : { labels }),
  ...(pid === undefined ? {} : { pid }),
});

const ADDRESS = s.string({ description: "A live terminal's address (t3, machine/t3)." });

export const conversationOps = (dt: Doriterm) => ({
  conversation: op({
    description:
      "Which conversation the agent in a terminal is in now. state known: id, to pass to terminals_send as expect.conversation. state unknown: reason; that agent gives no way to tell here, so never take it as unchanged. Works for claude, omo, and a codex started with -c 'tui.terminal_title=[\"thread-id\"]', on this machine or another.",
    input: s.object({ address: ADDRESS }),
    annotations: { readOnly: true, idempotent: true },
    run: ({ address }) => dt.terminal(address).conversation(),
  }),
  send: op({
    description:
      "Type a message into a terminal and press enter, only if it still holds what expect names. conversation_changed and conversation_unknown (kind wrong_state) and occupant_mismatch mean nothing was typed. A switch made after the check, before the text lands, is not seen. Refused on a terminal a person opened.",
    input: s.object({
      address: ADDRESS,
      text: s.string({ description: "The message." }),
      expect: s.optional(EXPECT),
      key: s.optional(
        s.string({
          description: "Deliver once: a second send with this key types nothing (duplicate).",
        }),
      ),
      ifStatus: s.optional(s.enum(["idle", "working"])),
    }),
    annotations: { idempotent: false, destructive: true },
    run: ({ address, text, expect, key, ifStatus }) =>
      dt.terminal(address).send(text, {
        ...(expect === undefined ? {} : { expect: occupantOf(expect) }),
        ...(key === undefined ? {} : { key }),
        ...(ifStatus === undefined ? {} : { ifStatus }),
      }),
  }),
});
