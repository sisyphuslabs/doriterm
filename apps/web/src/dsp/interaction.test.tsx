import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Profiler, act, memo } from "react";
import { createRoot } from "react-dom/client";
import { DspDocument, type DspNode } from "./document.ts";
import { SurfaceProvider, useSurface, type SurfaceAccess } from "./interaction.tsx";
import { NodeView } from "./kinds.tsx";

const noopSend = () => undefined;

const TrackedNode = memo(function TrackedNode({
  id,
  node,
  onRender,
}: {
  readonly id: string;
  readonly node: DspNode;
  readonly onRender: (id: string) => void;
}) {
  return (
    <Profiler id={id} onRender={onRender}>
      <NodeView node={node} />
    </Profiler>
  );
});

describe("SurfaceProvider", () => {
  beforeAll(() => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterAll(async () => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
    await GlobalRegistrator.unregister();
  });

  test("unchanged sibling NodeViews do not re-render when another node updates", async () => {
    const doc = new DspDocument("root");
    expect(
      doc.apply([
        [
          "add",
          "main",
          "root",
          null,
          {
            id: "main",
            k: "col",
            c: [
              { id: "stable", k: "button", p: { label: "Stable", act: "ok" } },
              { id: "streaming", k: "button", p: { label: "Step 0", act: "go" } },
            ],
          },
        ],
      ]),
    ).toEqual([]);

    const blobs = new Map();
    const renders = new Map<string, number>();
    const onRender = (id: string): void => {
      renders.set(id, (renders.get(id) ?? 0) + 1);
    };

    const view = (rootNode: DspNode, paneFocused = true) => {
      const main = rootNode.c[0];
      const stable = main?.c[0];
      const streaming = main?.c[1];
      if (stable === undefined || streaming === undefined) throw new Error("missing nodes");
      return (
        <SurfaceProvider root={rootNode} blobs={blobs} paneFocused={paneFocused} send={noopSend}>
          <TrackedNode id="stable" node={stable} onRender={onRender} />
          <TrackedNode id="streaming" node={streaming} onRender={onRender} />
        </SurfaceProvider>
      );
    };

    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const applyStep = async (step: number): Promise<void> => {
      expect(doc.apply([["set", "streaming", { label: `Step ${step}` }]])).toEqual([]);
      await act(async () => root.render(view(doc.root)));
    };
    try {
      await act(async () => root.render(view(doc.root)));
      expect(renders.get("stable")).toBe(1);
      expect(renders.get("streaming")).toBe(1);

      await applyStep(1);
      await applyStep(2);
      await applyStep(3);
      await applyStep(4);
      await applyStep(5);

      expect(renders.get("stable")).toBe(1);
      expect(renders.get("streaming")).toBe(6);

      // Confirm context-driven re-renders are detected when a real SurfaceContext dependency changes.
      await act(async () => root.render(view(doc.root, false)));
      expect(renders.get("stable")).toBe(2);
      expect(renders.get("streaming")).toBe(7);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  test("valuesAt and flip read the latest committed root without recreating context", async () => {
    const doc = new DspDocument("root");
    expect(
      doc.apply([
        [
          "add",
          "form",
          "root",
          null,
          {
            id: "form",
            k: "el",
            p: { tag: "form" },
            c: [
              { id: "r1", k: "el", p: { tag: "input", type: "radio", name: "pick", value: "a", checked: true } },
              { id: "r2", k: "el", p: { tag: "input", type: "radio", name: "pick", value: "b", checked: false } },
            ],
          },
        ],
      ]),
    ).toEqual([]);

    const blobs = new Map();
    const sent: Record<string, unknown>[] = [];
    const send = (event: Record<string, unknown>) => {
      sent.push(event);
    };
    const accesses: SurfaceAccess[] = [];

    function Probe() {
      const surface = useSurface();
      if (surface !== null) accesses.push(surface);
      return null;
    }

    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          <SurfaceProvider root={doc.root} blobs={blobs} send={send}>
            <Probe />
          </SurfaceProvider>,
        ),
      );
      const firstAccess = accesses.at(-1);
      expect(firstAccess?.valuesAt("form")).toEqual({ values: { pick: "a" } });

      expect(
        doc.apply([
          [
            "add",
            "r3",
            "form",
            null,
            { id: "r3", k: "el", p: { tag: "input", type: "radio", name: "pick", value: "c", checked: false } },
          ],
        ]),
      ).toEqual([]);

      await act(async () =>
        root.render(
          <SurfaceProvider root={doc.root} blobs={blobs} send={send}>
            <Probe />
          </SurfaceProvider>,
        ),
      );
      expect(accesses.at(-1)).toBe(firstAccess);

      const r3 = doc.root.c[0]?.c[2];
      if (r3 === undefined) throw new Error("missing r3");
      await act(async () => {
        firstAccess?.flip(r3);
      });
      expect(sent).toEqual([
        { ev: "change", id: "r3", name: "pick", value: "c", checked: true, values: { pick: "c" } },
      ]);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
