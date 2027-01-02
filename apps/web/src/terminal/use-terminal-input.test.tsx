import { HcConnection } from "@doriface/client";
import { ToastProvider } from "@doriface/ui";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act, startTransition, use } from "react";
import { createRoot } from "react-dom/client";
import { FakeCore } from "../../../../packages/client/src/testing/fake-core.ts";
import { HELLO_REPLY_LINE } from "../../../../packages/client/src/testing/fixtures.ts";
import type { WTerm } from "@wterm/react";
import { type TerminalInputPath } from "./terminal-input-path.ts";
import { useTerminalInput } from "./use-terminal-input.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test("a key queued during a suspended switch sizes and predicts only on the visible terminal", async () => {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const container = document.createElement("div");
  const root = createRoot(container);
  const calls: string[] = [];
  const switching = Promise.withResolvers<void>();
  const stream = { current: null };

  function Terminal({ address, wait }: { readonly address: string; readonly wait?: Promise<void> }) {
    const input = useTerminalInput({
      address,
      connection,
      handle: { current: null },
      wt: null,
      stream,
      typesComposition: false,
      transformInput: undefined,
      inputStarts: () => calls.push(`size ${address}`),
      predict: { current: () => calls.push(`predict ${address}`) },
    });
    if (wait) use(wait);
    return (
      <button type="button" onClick={() => input.typed("a")}>
        Type a
      </button>
    );
  }

  try {
    await act(async () =>
      root.render(
        <ToastProvider>
          <Terminal address="t1" />
        </ToastProvider>,
      ),
    );
    await act(async () =>
      startTransition(() =>
        root.render(
          <ToastProvider>
            <Terminal address="t2" wait={switching.promise} />
          </ToastProvider>,
        ),
      ),
    );
    const button = container.querySelector("button");
    if (button === null) throw new Error("the visible terminal lost its input");
    button.click();
    await act(async () => switching.resolve());
    button.click();
    expect(calls).toEqual(["size t1", "predict t1", "size t2", "predict t2"]);
  } finally {
    await act(async () => root.unmount());
    connection.close();
  }
});

test("what the renderer hands over is told apart: keys, pastes in either event, mouse reports and answers", async () => {
  const core = new FakeCore();
  const opening = HcConnection.open(core.client);
  await core.waitHello();
  core.push(`${HELLO_REPLY_LINE}\n`);
  const connection = await opening;
  const element = document.createElement("div");
  const field = element.appendChild(document.createElement("textarea"));
  const wt = { element, takeComposition: () => "" } as unknown as WTerm;
  const root = createRoot(document.createElement("div"));
  let path: TerminalInputPath | undefined;
  function Terminal() {
    path = useTerminalInput({
      address: "t1",
      connection,
      handle: { current: null },
      wt,
      stream: { current: null },
      typesComposition: false,
      transformInput: undefined,
    });
    return null;
  }
  // The renderer hands over both through one callback, inside the event that brought them.
  field.addEventListener("mousedown", () => path?.typedInto("\u001b[<0;3;4M"));
  for (const type of ["keydown", "paste", "input"]) field.addEventListener(type, () => path?.typedInto(type));
  try {
    await act(async () =>
      root.render(
        <ToastProvider>
          <Terminal />
        </ToastProvider>,
      ),
    );
    field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "a" }));
    field.dispatchEvent(new Event("paste", { bubbles: true }));
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
    field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    path?.pasted("confirmed");
    field.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    path?.answered("answer");
    expect(path?.pending.current.map(({ kind }) => kind)).toEqual([
      "key",
      "paste",
      "paste",
      "key",
      "paste",
      "pointer",
      "answer",
    ]);
  } finally {
    await act(async () => root.unmount());
    connection.close();
  }
});
