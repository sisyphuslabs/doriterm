import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SpaceNewTab } from "./space-new-tab.tsx";

describe("a space's New tab, the + in its nav bar (audit F6)", () => {
  test("names the space it opens a tab in, as one round + in the bar", () => {
    const markup = renderToStaticMarkup(<SpaceNewTab space="website" disabled={false} onNew={() => undefined} />);
    expect(markup).toContain('aria-label="New tab in website"');
    expect(markup).not.toMatch(/\sdisabled=""/);
  });

  test("waits, disabled, while the space's machine can take no new tab", () => {
    const markup = renderToStaticMarkup(<SpaceNewTab space="website" disabled onNew={() => undefined} />);
    expect(markup).toMatch(/\sdisabled=""/);
  });
});
