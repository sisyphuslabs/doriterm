import { afterAll, beforeAll, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { changesGroup, useSpaceChanges } from "./palette-changes.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test("changes that cannot be read say why, and another space never shows that answer", async () => {
  const answers: ((done: { code: number; stdout: string; stderr: string }) => void)[] = [];
  const connection = { call: () => new Promise((resolve) => answers.push(resolve)) } as unknown as HcConnection;
  const drawn: string[] = [];
  function Changes({ dir }: { readonly dir: string | null }) {
    const root = dir === null ? null : { space: dir, machine: undefined, dir };
    const row = changesGroup(useSpaceChanges(connection, root, true))[0];
    drawn.push([row?.label, row?.hint].filter(Boolean).join(": "));
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Changes dir="/one" />));
  expect(drawn.at(-1)).toBe("Reading the space's changes…");
  await act(async () => answers[0]?.({ code: 3, stdout: "", stderr: "" }));
  expect(drawn.at(-1)).toBe("Can't read changes: no such folder");
  drawn.length = 0;
  await act(async () => root.render(<Changes dir="/two" />));
  expect(new Set(drawn)).toEqual(new Set(["Reading the space's changes…"]));
  await act(async () => root.render(<Changes dir={null} />));
  expect(drawn.at(-1)).toBe("Can't read changes: This space has no folder");
  await act(async () => root.unmount());
});
