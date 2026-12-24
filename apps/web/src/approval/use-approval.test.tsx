import { HcConnection } from "@doriface/client";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, startTransition, use, useState } from "react";
import { createRoot } from "react-dom/client";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE } from "../../../../packages/client/src/testing/fixtures.ts";
import { CLAUDE_PROMPT_SCREEN } from "../../../../packages/protocol/src/testing/approval-screens.ts";
import { CLAUDE_BLOCKED, terminalAt } from "../../../../packages/protocol/src/testing/approval-terminal.ts";
import type { Session } from "../workspace/model.ts";
import { useApproval } from "./use-approval.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test("a pending dismissal cannot hide the visible card from its completion read", async () => {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const host = document.createElement("div");
  const root = createRoot(host);
  const pending = Promise.withResolvers<void>();
  const reply = async (method: string, result: unknown) => {
    const { id } = await core.waitRequest(method);
    core.pushFrame(0, 0, JSON.stringify({ id, jsonrpc: "2.0", result }));
  };
  function Screen({ terminal }: { readonly terminal: Session }) {
    const { approval } = useApproval(connection, terminal);
    const [leaving, setLeaving] = useState(false);
    if (leaving) use(pending.promise);
    if (!approval) return null;
    const leave = () =>
      startTransition(() => {
        approval.dismiss();
        setLeaving(true);
      });
    return (
      <button type="button" onClick={leave}>
        {approval.mark.prompt.question}
      </button>
    );
  }
  try {
    const blocked = terminalAt("t3", CLAUDE_BLOCKED);
    await act(async () => root.render(<Screen terminal={blocked} />));
    await act(async () => {
      await reply("terminal.get", blocked);
      await reply("terminal.read", { text: CLAUDE_PROMPT_SCREEN, complete: true, how: "screen" });
    });
    await act(async () => root.render(<Screen terminal={terminalAt("t3", null)} />));
    const card = host.querySelector("button");
    if (!card) throw new Error("The test prompt did not appear");
    await act(async () => card.click());
    expect(host.contains(card)).toBe(true);

    await act(async () => reply("doc.get", { value: null, version: 0 }));
    expect(host.contains(card)).toBe(false);
  } finally {
    await act(async () => {
      pending.resolve();
      root.unmount();
    });
    connection.close();
  }
});

test("a card stays with its own terminal when the pane shows another one", async () => {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const host = document.createElement("div");
  const root = createRoot(host);
  const reply = async (method: string, result: unknown) => {
    const { id } = await core.waitRequest(method);
    core.pushFrame(0, 0, JSON.stringify({ id, jsonrpc: "2.0", result }));
  };
  function Screen({ terminal }: { readonly terminal: Session }) {
    const { approval, card } = useApproval(connection, terminal);
    return `${approval?.mark.terminal ?? "no card"}, ${card}`;
  }
  try {
    const blocked = terminalAt("t3", CLAUDE_BLOCKED);
    await act(async () => root.render(<Screen terminal={blocked} />));
    await act(async () => {
      await reply("terminal.get", blocked);
      await reply("terminal.read", { text: CLAUDE_PROMPT_SCREEN, complete: true, how: "screen" });
    });
    expect(host.textContent).toBe("t3, shown");
    await act(async () => root.render(<Screen terminal={terminalAt("t4", null)} />));
    expect(host.textContent).toBe("no card, none");
  } finally {
    await act(async () => root.unmount());
    connection.close();
  }
});
