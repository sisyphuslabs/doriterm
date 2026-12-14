import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SpaceMore } from "./space-more.tsx";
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

const classOf = (markup: string): string => /class="([^"]*)"/.exec(markup)?.[1] ?? "";

test("the nav bar's + and ⋯ are one style: both round on the selected tone", () => {
  const plus = classOf(renderToStaticMarkup(<SpaceNewTab space="website" disabled={false} onNew={() => undefined} />));
  const more = classOf(
    renderToStaticMarkup(
      <SpaceMore space={{ id: "m:web", name: "website" } as Parameters<typeof SpaceMore>[0]["space"]} />,
    ),
  );
  for (const token of ["rounded-full", "bg-selected"]) {
    expect(plus).toContain(token);
    expect(more).toContain(token);
  }
});
