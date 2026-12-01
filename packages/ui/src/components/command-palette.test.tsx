import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CommandPalette, type Command } from "./command-palette.tsx";

const rows: readonly Command[] = [
  { id: "files", label: "Find files in this space", group: "Files", disabled: true, hint: "Needs a newer core" },
  { id: "deploy", label: "deploy", group: "Agents" },
];

test("the highlight starts on the first row Enter can run, past a listed-but-unavailable one", () => {
  const html = renderToStaticMarkup(<CommandPalette commands={rows} />);
  expect(html).toMatch(/aria-activedescendant="[^"]*-deploy"/);
});

test("with only unavailable rows, the first one is highlighted", () => {
  const html = renderToStaticMarkup(<CommandPalette commands={rows.slice(0, 1)} />);
  expect(html).toMatch(/aria-activedescendant="[^"]*-files"/);
});
