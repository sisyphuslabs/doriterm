import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SpaceNav, type SpaceNavProps } from "./space-nav.tsx";

const nav = (extra: Partial<SpaceNavProps> = {}): string =>
  renderToStaticMarkup(
    <SpaceNav
      from="spaces"
      onBack={() => undefined}
      title="website"
      subtitle="studio · 3 tabs"
      tab="terminals"
      onTab={() => undefined}
      changes
      needsYou={0}
      {...extra}
    />,
  );

const segments = (markup: string): string[] =>
  [...markup.matchAll(/<button[^>]*aria-pressed="(?:true|false)"[^>]*>(.*?)<\/button>/g)].map((match) =>
    (match[1] ?? "").replace(/<[^>]+>/g, ""),
  );

describe("a space's nav bar on a phone (audit F1, F2)", () => {
  test("switches Terminals, Files and Changes in place, and Devices is not one of them", () => {
    expect(segments(nav())).toEqual(["Terminals", "Files", "Changes"]);
    expect(nav()).not.toContain(">Devices<");
  });

  test("without an inspector on its machine the space has no Changes", () => {
    expect(segments(nav({ changes: false }))).toEqual(["Terminals", "Files"]);
  });

  test("Back is labelled with the list it returns to", () => {
    expect(nav()).toContain('aria-label="Back to Spaces"');
    expect(nav({ from: "agents" })).toContain('aria-label="Back to Agents"');
  });

  test("the thumb sits under the view in view, and Terminals says how many need you", () => {
    expect(nav({ tab: "changes" })).toContain('data-at="2"');
    const waiting = nav({ needsYou: 2 });
    expect(waiting).toContain("data-segment-needs-you");
    expect(waiting).toContain(", 2 need you");
    expect(nav()).not.toContain("data-segment-needs-you");
  });
});
