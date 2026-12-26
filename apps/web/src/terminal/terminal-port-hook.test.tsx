import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { pressListeners, terminalField, withPortDocument } from "./terminal-port-fixture.ts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { regainingFocus, type TerminalPort, useTerminalPort } from "./terminal-port.ts";

withPortDocument();

function phoneTerminal() {
  return { ...terminalField(true, "none"), listeners: pressListeners() };
}

const send = (): void => undefined;
/** The port the view hands out last, as its onPort hears it. */
function seenPort() {
  const seen: { port: TerminalPort | null } = { port: null };
  const onPort = (next: TerminalPort | null): void => {
    seen.port = next;
  };
  return { seen, onPort };
}
const pasteFiles = (): void => undefined;

function Port(props: {
  readonly handle: Parameters<typeof useTerminalPort>[0];
  readonly onPort: (port: TerminalPort | null) => void;
  readonly softKeyboard: boolean;
}) {
  useTerminalPort(props.handle, send, props.onPort, pasteFiles, props.softKeyboard);
  return null;
}

let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

describe("a terminal view's port across a press (#2048)", () => {
  test("a terminal unmounted mid-press leaves no listener on the window and no field marked", async () => {
    const { handle, field, listeners } = phoneTerminal();
    const { seen, onPort } = seenPort();
    await act(async () => root.render(<Port handle={handle} onPort={onPort} softKeyboard />));
    seen.port?.letGo(undefined, 1);
    expect(listeners().length).toBe(4);
    expect(regainingFocus(field)).toBe(true);
    // The pane goes, and its terminal with it.
    field.remove();
    handle.current = null;
    await act(async () => root.unmount());
    expect(listeners().length).toBe(0);
    expect(field.ownerDocument.activeElement).toBe(document.body);
    expect(regainingFocus(field)).toBe(false);
  });

  test("a new onPort alone keeps the press; a port the view replaces mid-press gives its field the focus back", async () => {
    const { handle, field, listeners } = phoneTerminal();
    const first = seenPort();
    await act(async () => root.render(<Port handle={handle} onPort={first.onPort} softKeyboard />));
    const holding = first.seen.port;
    holding?.letGo(undefined, 1);
    const second = seenPort();
    await act(async () => root.render(<Port handle={handle} onPort={second.onPort} softKeyboard />));
    expect(second.seen.port).toBe(holding);
    expect(listeners().length).toBe(4);
    await act(async () => root.render(<Port handle={handle} onPort={second.onPort} softKeyboard={false} />));
    expect(second.seen.port).not.toBe(holding);
    expect(listeners().length).toBe(0);
    expect(field.ownerDocument.activeElement).toBe(field);
    expect(regainingFocus(field)).toBe(false);
    await act(async () => root.unmount());
  });
});
