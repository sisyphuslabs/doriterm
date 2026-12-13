import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownModes } from "./text-controls.tsx";
import { ViewerNamesFile } from "./viewer-header.tsx";

const modes = (named: boolean): string =>
  renderToStaticMarkup(
    <ViewerNamesFile.Provider value={named}>
      <MarkdownModes mode="preview" onMode={() => undefined} />
    </ViewerNamesFile.Provider>,
  );

describe("Markdown's views (audit F4)", () => {
  test("a pane beside others keeps the three views as buttons", () => {
    const pane = modes(true);
    expect(pane).toContain('aria-label="Markdown view"');
    expect(pane.match(/aria-pressed=/g)).toHaveLength(3);
  });

  test("the phone's file screen puts them in one ⋯ menu that names the view in use, never three cut-off tabs", () => {
    const phone = modes(false);
    expect(phone).toContain('aria-label="Markdown view: Preview"');
    expect(phone).not.toContain("aria-pressed=");
  });
});
