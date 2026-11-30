import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FirstRun } from "./first-run.tsx";
import { storageClearedStore } from "../storage/storage-mark.ts";
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";

test("a stranger with empty storage is offered Join a mesh and Paste invite", () => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const html = renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <FirstRun />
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
      <FirstRun />
    </RouterContextProvider>,
  );
}

test("a launch whose storage was cleared says so on Join a mesh, and a new device does not", () => {
  storageClearedStore.set(false);
  expect(render()).not.toContain("storage was cleared");
  storageClearedStore.set(true);
  const html = render();
  storageClearedStore.set(false);
  expect(html).toContain("This device&#x27;s storage was cleared");
  expect(html).toContain("Join a mesh");
});
