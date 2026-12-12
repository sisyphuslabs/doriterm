import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { TerminalPort } from "../terminal/terminal-port.ts";
import { type PaneSends, usePaneSends } from "./pane-sends.ts";

function sends(): PaneSends {
  let held: PaneSends | undefined;
  const Probe = () => {
    held = usePaneSends();
    return null;
  };
  renderToStaticMarkup(createElement(Probe));
  if (held === undefined) throw new Error("the hook did not render");
  return held;
}

const none = (): void => undefined;
const port = (sent: string[]): TerminalPort => ({
  send: (data) => void sent.push(String(data)),
  paste: none,
  pasteFiles: none,
  commitComposition: none,
  focus: none,
  letGo: none,
  quiet: none,
});

test("text held for a pane that is not shown yet is typed once its view attaches, and only once", () => {
  const pane = sends();
  const sent: string[] = [];
  pane.typeWhenShown("build-box/t9", "bun run deploy");
  expect(sent).toEqual([]);
  pane.onPort("build-box/t9")(port(sent));
  pane.onPort("build-box/t9")(port(sent));
  expect(sent).toEqual(["bun run deploy"]);
});

test("a pane already shown gets the text at once", () => {
  const pane = sends();
  const sent: string[] = [];
  pane.onPort("t4")(port(sent));
  pane.typeWhenShown("t4", "make");
  expect(sent).toEqual(["make"]);
});
