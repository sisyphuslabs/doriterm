import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MarkdownModes, ViewerModesInMenu } from "./text-controls.tsx";
import { ViewerNamesFile } from "./viewer-header.tsx";

const modes = (phone: boolean, named = true): string =>
  renderToStaticMarkup(
    <ViewerNamesFile.Provider value={named}>
      <ViewerModesInMenu.Provider value={phone}>
        <MarkdownModes mode="preview" onMode={() => undefined} />
      </ViewerModesInMenu.Provider>
    </ViewerNamesFile.Provider>,
  );

describe("Markdown's views (audit F4)", () => {
  test("a pane beside others keeps the three views as buttons, also where its frame names the file (desktop inspector)", () => {
    expect(modes(false, false).match(/aria-pressed=/g)).toHaveLength(3);
    const pane = modes(false);
    expect(pane).toContain('aria-label="Markdown view"');
    expect(pane.match(/aria-pressed=/g)).toHaveLength(3);
  });

  test("the phone's file screen puts them in one ⋯ menu that names the view in use, never three cut-off tabs", () => {
    const phone = modes(true, false);
    expect(phone).toContain('aria-label="Markdown view: Preview"');
    expect(phone).not.toContain("aria-pressed=");
  });
});
