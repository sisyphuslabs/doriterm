import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { JoinLanding } from "./join-landing.tsx";
import { type StorageMark, storageMarkStore } from "../storage/storage-mark.ts";
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";

test("a stranger with empty storage is offered Join a mesh and Paste invite", () => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const html = renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <JoinLanding />
    </RouterContextProvider>,
  );
  expect(html).toContain("Join a mesh");
  expect(html).toContain("Paste invite");
  expect(html).not.toContain("Pair it again");
});

function render(): string {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <JoinLanding />
    </RouterContextProvider>,
  );
}

test.each([
  { mark: { kind: "new" }, shown: null },
  { mark: { kind: "removed" }, shown: "removed" },
  { mark: { kind: "cleared", container: "app", kept: "kept" }, shown: "cleared-app" },
  { mark: { kind: "cleared", container: null, kept: null }, shown: "cleared" },
  { mark: { kind: "cleared", container: "tab", kept: "best-effort" }, shown: "cleared-tab" },
  { mark: { kind: "sibling", from: "tab" }, shown: "sibling-tab" },
  { mark: { kind: "sibling", from: "app" }, shown: "sibling-app" },
] satisfies { mark: StorageMark; shown: string | null }[])(
  "Join a mesh for an empty launch with mark $mark shows $shown",
  ({ mark, shown }) => {
    storageMarkStore.set(mark);
    const html = render();
    storageMarkStore.set({ kind: "new" });
    expect(html).toContain("Join a mesh");
    const found = /data-storage-mark="([a-z-]+)"/.exec(html)?.[1] ?? null;
    expect(found).toBe(shown);
    // The app has seen a missing pairing, never who cleared the storage (#5238).
    expect(html).not.toMatch(/(?:iOS|Safari|browser) (?:cleared|removed|deleted)|storage was cleared/);
    expect(html.includes("Doriterm removed")).toBe(mark.kind === "removed");
  },
);
