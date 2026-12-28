import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DspNode } from "./document.ts";
import { SlashMenu } from "./kinds-slash-menu.tsx";

const node: DspNode = {
  id: "dock/slashmenu",
  k: "slashMenu",
  c: [],
  p: { index: 0, items: [{ name: "help", description: "show help" }, { name: "model" }] },
};

test("every slash-menu row is a 44 px touch target on a coarse pointer and stays compact on a fine one (#4682)", () => {
  const markup = renderToStaticMarkup(<SlashMenu node={node} />);
  const rows = [...markup.matchAll(/role="option"[^>]*?class="([^"]*)"/g)].map((match) =>
    (match[1] ?? "").split(/\s+/),
  );
  expect(rows).toHaveLength(2);
  for (const classes of rows) {
    expect(classes).toContain("coarse:min-h-11");
    expect(classes).toContain("py-1");
  }
});
