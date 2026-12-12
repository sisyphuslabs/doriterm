import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { makeEl, swapGlobals, wtermDist as dist } from "./wterm-gpu-fakes.ts";

/**
 * The installed (patched) @wterm/dom Renderer draws its WebGL frame again when the terminal element's classes change:
 * focus and blink classes move the cursor without output. A class list written again with the classes it had is a
 * mutation all the same, and has no new cursor to draw.
 */
const { Renderer } = (await import(join(dist, "renderer.js"))) as {
  Renderer: new (container: object, options?: { renderer?: string; colorHost?: object }) => Record<string, unknown>;
};

type Records = readonly { readonly oldValue: string | null }[];

let restore = (): void => {};
afterEach(() => restore());

const element = () => ({ ...makeEl(), replaceChildren() {} });

test("a class list written again with the classes it had draws nothing; one that changed draws the cursor once", () => {
  const observer: { report?: (records: Records) => void; watched?: unknown } = {};
  const host = {
    ...makeEl(),
    classes: "wterm focused",
    getAttribute: (name: string) => (name === "class" ? host.classes : null),
  };
  restore = swapGlobals({
    document: { createElement: element, createDocumentFragment: element },
    getComputedStyle: () => ({ fontFamily: "monospace", fontSize: "13px", getPropertyValue: () => "" }),
    MutationObserver: class {
      constructor(callback: (records: Records) => void) {
        observer.report = callback;
      }
      observe(_target: unknown, init: unknown): void {
        observer.watched = init;
      }
      disconnect(): void {}
    },
  });
  const renderer = new Renderer({ ...element(), parentElement: host }, { renderer: "webgl", colorHost: host });
  const drawn: string[] = [];
  renderer["gpu"] = {};
  renderer["gpuShown"] = true;
  renderer["_applyGpuCursor"] = () => void drawn.push("cursor");
  renderer["_drawGpu"] = () => void drawn.push("draw");
  (renderer["_observeHost"] as () => void).call(renderer);
  expect(observer.watched).toMatchObject({ attributeFilter: ["class"], attributeOldValue: true });

  observer.report?.([{ oldValue: "wterm focused" }]);
  expect(drawn).toEqual([]);

  host.classes = "wterm";
  observer.report?.([{ oldValue: "wterm focused" }]);
  expect(drawn).toEqual(["cursor", "draw"]);
});
