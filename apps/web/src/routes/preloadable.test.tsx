import { afterEach, beforeEach, expect, test } from "bun:test";
import { act, Suspense } from "react";
import { createRoot, type Root } from "react-dom/client";
import { preloadable } from "./preloadable.tsx";

// bun test has no DOM: React's client renderer reads `window` and a container, which stand in here and go after each test.
const view = { HTMLIFrameElement: function NoFrame() {}, document: { activeElement: null } };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  addEventListener() {},
  removeEventListener() {},
  ownerDocument: { addEventListener() {}, removeEventListener() {}, defaultView: view },
} as unknown as Element;

let root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: view });
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  for (const key of ["IS_REACT_ACT_ENVIRONMENT", "window"]) Reflect.deleteProperty(globalThis, key);
});

function drawing(): { readonly drawn: string[]; Fallback(): null; Loaded(props: { readonly name: string }): null } {
  const drawn: string[] = [];
  return {
    drawn,
    Fallback() {
      drawn.push("fallback");
      return null;
    },
    Loaded({ name }) {
      drawn.push(name);
      return null;
    },
  };
}

test("code loaded before the first draw draws in that draw, never its fallback (#3459 S5)", async () => {
  // A fallback committed first holds the real screen back by React's 300 ms Suspense throttle on a desktop launch.
  const { drawn, Fallback, Loaded } = drawing();
  const workspace = preloadable(async () => Loaded);
  await workspace.preload();
  await act(async () =>
    root.render(
      <Suspense fallback={<Fallback />}>
        <workspace.Component name="workspace" />
      </Suspense>,
    ),
  );
  expect(drawn).toEqual(["workspace"]);
});

test("code still loading draws the fallback, then the component once it loads", async () => {
  const { drawn, Fallback, Loaded } = drawing();
  const code = Promise.withResolvers<typeof Loaded>();
  const workspace = preloadable(() => code.promise);
  await act(async () =>
    root.render(
      <Suspense fallback={<Fallback />}>
        <workspace.Component name="workspace" />
      </Suspense>,
    ),
  );
  expect(drawn).toEqual(["fallback"]);
  await act(async () => code.resolve(Loaded));
  expect(drawn.at(-1)).toBe("workspace");
});

test("code that fails to load stays failed, as React.lazy's: a retry rethrows it and requests nothing new", async () => {
  // The error boundary shows the failure and a page reload loads again, so a chunk that cannot load is never fetched in a
  // loop by React's retries.
  let loads = 0;
  const workspace = preloadable(async (): Promise<() => null> => {
    loads += 1;
    throw new Error("chunk failed");
  });
  await expect(workspace.preload()).rejects.toThrow("chunk failed");
  await expect(workspace.preload()).rejects.toThrow("chunk failed");
  expect(workspace.preload()).toBe(workspace.preload());
  expect(loads).toBe(1);
});

test("the code is loaded once, however often it is preloaded and drawn", async () => {
  const { Fallback, Loaded } = drawing();
  let loads = 0;
  const workspace = preloadable(async () => {
    loads += 1;
    return Loaded;
  });
  await workspace.preload();
  await workspace.preload();
  await act(async () =>
    root.render(
      <Suspense fallback={<Fallback />}>
        <workspace.Component name="a" />
        <workspace.Component name="b" />
      </Suspense>,
    ),
  );
  expect(loads).toBe(1);
});
