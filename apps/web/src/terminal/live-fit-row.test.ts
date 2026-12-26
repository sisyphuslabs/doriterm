import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { expect, test } from "bun:test";
import { join } from "node:path";
import { wtermDist } from "./wterm-gpu-fakes.ts";

interface Cell {
  readonly char: number;
  readonly fg: number;
  readonly bg: number;
  readonly flags: number;
}

interface RowRenderer {
  cols: number;
  _buildRowContent(
    row: HTMLElement,
    read: (column: number) => Cell,
    length: number,
    cursor: number,
    index: number,
  ): void;
  destroy(): void;
}

const { Renderer } = (await import(join(wtermDist, "renderer.js"))) as {
  Renderer: {
    new (grid: HTMLElement): RowRenderer;
    holdGpuTarget(host: HTMLElement): () => void;
  };
};

// A live fit reuses a row at a different point in the wrapped text. Both the number of
// coloured runs before its plain tail and the amount of padding in the tail can change.
test("a local drag keeps the plain text node as coloured runs wrap into and out of the row", async () => {
  GlobalRegistrator.register();
  const host = document.createElement("div");
  const grid = host.appendChild(document.createElement("div"));
  const row = grid.appendChild(document.createElement("div"));
  const renderer = new Renderer(grid);
  const release = Renderer.holdGpuTarget(host);
  const draw = (text: string, colours: readonly number[]): void => {
    renderer.cols = text.length;
    renderer["_buildRowContent"](
      row,
      (col) => ({ char: text.charCodeAt(col), fg: colours[col] ?? 256, bg: 256, flags: 0 }),
      text.length,
      -1,
      0,
    );
    expect(row.textContent).toBe(text);
  };
  try {
    draw("tail  ", []);
    const tail = row.lastChild?.firstChild;
    expect(tail?.nodeType).toBe(Node.TEXT_NODE);
    draw("RGB plain", [1, 2, 4]);
    expect(row.childElementCount).toBe(4);
    expect(row.lastChild?.firstChild === tail).toBe(true);
    draw("xyz ", []);
    expect(row.childElementCount).toBe(1);
    expect(row.lastChild?.firstChild === tail).toBe(true);
    draw("red", [1, 1, 1]);
    expect(row.lastChild?.firstChild === tail).toBe(false);
  } finally {
    release();
    renderer.destroy();
    await GlobalRegistrator.unregister();
  }
});
