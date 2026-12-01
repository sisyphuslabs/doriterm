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

test("a row named exactly what was typed takes the highlight over earlier partial matches", () => {
  const commands: readonly Command[] = [
    { id: "file", label: "src/settings.ts", group: "Files" },
    { id: "settings", label: "Settings", group: "Actions" },
  ];
  const html = renderToStaticMarkup(<CommandPalette commands={commands} defaultQuery="settings" />);
  expect(html).toMatch(/aria-activedescendant="[^"]*-settings"/);
});

test("a quiet group's row does not take the first highlight while a command matches too", () => {
  const commands: readonly Command[] = [
    { id: "file", label: "src/settings.ts", group: "Files" },
    { id: "open", label: "Open settings", group: "General" },
  ];
  const html = renderToStaticMarkup(
    <CommandPalette commands={commands} defaultQuery="settings" quietGroups={["Files"]} />,
  );
  expect(html).toMatch(/aria-activedescendant="[^"]*-open"/);
});

test("with only quiet-group rows listed, the first of them is highlighted", () => {
  const commands: readonly Command[] = [{ id: "file", label: "src/settings.ts", group: "Files" }];
  const html = renderToStaticMarkup(
    <CommandPalette commands={commands} defaultQuery="settings" quietGroups={["Files"]} />,
  );
  expect(html).toMatch(/aria-activedescendant="[^"]*-file"/);
});
