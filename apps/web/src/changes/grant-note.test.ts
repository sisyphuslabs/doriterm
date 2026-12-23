import { expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GrantNote } from "./changes-list.tsx";

const note = (...features: string[]) =>
  renderToStaticMarkup(
    createElement(GrantNote, { connection: { features: new Set(features) } as unknown as HcConnection }),
  );

test("only a core that checks what agents do with git makes the panel promise it (#5052)", () => {
  expect(note("git")).toContain("without your OK");
  expect(note()).not.toContain("without your OK");
  expect(note()).toContain(
    "Agents can change this repository without asking you. Permission checks need a newer herdr-core.",
  );
});
