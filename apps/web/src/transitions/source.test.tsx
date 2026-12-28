import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { TransitionOrigin, type TransitionOrigins, useSurfaceRef } from "@doriface/ui";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, type ReactNode, use } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useTransitionSources } from "./source.ts";

let root: Root;
let host: HTMLElement;

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

function Surface() {
  return <div ref={useSurfaceRef("route")} />;
}

/** `beside` stays mounted under the origins, as the workspace does; `settings` is the screen /settings mounts. */
async function open(beside: ReactNode, settings: () => ReactNode) {
  function Provider() {
    const { source } = useTransitionSources();
    return (
      <TransitionOrigin value={source}>
        {beside}
        <Outlet />
      </TransitionOrigin>
    );
  }
  const rootRoute = createRootRoute({ component: Provider });
  const screen = (path: string, component: () => ReactNode) =>
    createRoute({ getParentRoute: () => rootRoute, path, component });
  const router = createRouter({
    routeTree: rootRoute.addChildren([screen("/", () => null), screen("/settings", settings)]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
    scrollRestoration: false,
  });
  await act(async () => {
    await router.load();
    root.render(<RouterProvider router={router} />);
  });
  const click = async (to: string) => {
    const control = document.body.appendChild(document.createElement("button"));
    control.addEventListener("click", () => void router.navigate({ to }));
    await act(async () => {
      control.click();
      await router.load();
    });
    return control;
  };
  return { click };
}

test("a navigation leaves what reads the origins undrawn and gives its control to the new route", async () => {
  const drawn: (TransitionOrigins | null)[] = [];
  const opened: (Element | undefined)[] = [];
  function Reader() {
    drawn.push(use(TransitionOrigin));
    return null;
  }
  function Settings() {
    const origins = use(TransitionOrigin);
    return <p ref={(node) => void (node && opened.push(origins?.route()?.element?.deref()))} />;
  }
  const { click } = await open(<Reader />, Settings);
  const gear = await click("/settings");
  expect(opened).toEqual([gear]);
  expect(drawn).toHaveLength(1);
});

test("a route surface that mounted without an opening control never takes a later navigation's", async () => {
  const { click } = await open(<Surface />, () => null);
  const surface = host.querySelector("div");
  await click("/settings");
  expect(host.querySelector("div")).toBe(surface);
  expect(surface?.style.transformOrigin).toBe("");
});
