import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentCard } from "./agent-card.tsx";
import type { Agent } from "./agent-row.tsx";
import type { AgentStatus } from "./status.tsx";

const agent = (status: AgentStatus, extra: Partial<Agent> = {}): Agent => ({
  id: "t1",
  name: "deploy",
  status,
  detail: "Approve the production deploy",
  space: "website",
  age: "3m",
  ...extra,
});

const card = (status: AgentStatus, extra: Partial<Agent> = {}): string =>
  renderToStaticMarkup(<AgentCard agent={agent(status, extra)} />);

/** The class list of the element carrying `marker`, as React writes it right after the marker attribute. */
const classOf = (markup: string, marker: string): string =>
  new RegExp(`${marker}[^>]*?class="([^"]*)"`).exec(markup)?.[1] ?? "";
/** The text of the element carrying `marker`, or null when the card does not draw it. */
const textOf = (markup: string, marker: string): string | null =>
  new RegExp(`${marker}[^>]*>([^<]*)<`).exec(markup)?.[1] ?? null;
const name = (markup: string): string => classOf(markup, 'title="deploy"');
/** The word the state glyph is named by for assistive tech: the glyph's own label, null when it is decorative. */
const glyph = (markup: string): string | null => /role="img" aria-label="([^"]*)"/.exec(markup)?.[1] ?? null;

describe("AgentCard: one card per state on the phone (#3020)", () => {
  test("Needs you: the blocked outline and the chip, and no second glyph", () => {
    const markup = card("blocked");
    expect(markup).toContain('data-status="blocked"');
    expect(classOf(markup, "data-card-body")).toContain("ring-status-blocked");
    expect(classOf(markup, "data-card-body")).toContain("border-status-blocked");
    expect(markup).toContain(">Needs you<");
    expect(glyph(markup)).toBeNull();
  });

  test.each([
    ["done", "Done"],
    ["working", "Working"],
    ["idle", "Idle"],
    ["unknown", "Unknown"],
  ] as const)("%s: its glyph named by its word, the hairline edge, no chip", (status, word) => {
    const markup = card(status);
    expect(markup).toContain(`data-status="${status}"`);
    expect(glyph(markup)).toBe(word);
    expect(classOf(markup, "data-card-body")).toContain("border-border");
    expect(classOf(markup, "data-card-body")).not.toContain("ring-status-blocked");
    expect(markup).not.toContain(">Needs you<");
  });

  test("Idle and an unreachable machine's agent read in the muted ink; the others in the foreground", () => {
    for (const status of ["idle", "unknown"] as const) expect(name(card(status))).toContain("text-muted-foreground");
    for (const status of ["blocked", "done", "working"] as const)
      expect(name(card(status))).toContain("text-foreground");
  });

  test("three lines: name and age, what it said, then space and machine", () => {
    const markup = card("working", { machine: "build-box" });
    expect(textOf(markup, "<time")).toBe("3m");
    expect(textOf(markup, "data-card-said")).toBe("Approve the production deploy");
    expect(markup).toMatch(/data-card-where[\s\S]*title="website"[\s\S]*title="build-box"/);
  });

  test("with nothing said the detail is the space's name, drawn once, and an age under a minute is not drawn", () => {
    const markup = card("idle", { detail: "website", age: "<1m" });
    expect(textOf(markup, "data-card-said")).toBeNull();
    expect(markup).toMatch(/data-card-where[\s\S]*title="website"/);
    expect(markup).not.toContain(">·<");
    expect(markup).not.toContain("<time");
  });

  test("leads with its space's avatar tile when the space has a colour, and draws none without one", () => {
    expect(card("working", { spaceColor: "blue" })).toMatch(/size-8 rounded-lg[^"]*">W</);
    expect(card("working")).not.toContain("size-8 rounded-lg");
  });

  test("a sub-agent keeps the tree gutter left of its card, capped at the phone's two levels", () => {
    const markup = card("working", { depth: 3, guides: ["│", "│", "└"] });
    expect(markup).toContain('data-tree-guides="true" data-depth="2"');
  });
});
