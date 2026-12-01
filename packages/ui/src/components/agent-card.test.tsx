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
/** The word the state glyph is named by for assistive tech. */
const glyph = (markup: string): string | null => /role="img" aria-label="([^"]*)"/.exec(markup)?.[1] ?? null;

describe("AgentCard: a row of its state's card on the phone (phone redesign P1)", () => {
  test.each([
    ["done", "Done"],
    ["working", "Working"],
    ["idle", "Idle"],
    ["unknown", "Unknown"],
  ] as const)("%s: its glyph on the tile, named by its word", (status, word) => {
    const markup = card(status);
    expect(markup).toContain(`data-status="${status}"`);
    expect(glyph(markup)).toBe(word);
  });

  test("blocked: its glyph is drawn but not named, since the Needs you header or the row's chip says it once", () => {
    const markup = card("blocked");
    expect(markup).toContain('data-status="blocked"');
    expect(glyph(markup)).toBeNull();
  });

  test("news has the unread dot: a question waiting and a finished turn; the others none", () => {
    for (const status of ["blocked", "done"] as const) expect(card(status)).toContain("data-card-unread");
    for (const status of ["working", "idle", "unknown"] as const)
      expect(card(status)).not.toContain("data-card-unread");
  });

  test("Idle and an unreachable machine's agent read in the muted ink; the others in the foreground", () => {
    for (const status of ["idle", "unknown"] as const) expect(name(card(status))).toContain("text-muted-foreground");
    for (const status of ["blocked", "done", "working"] as const)
      expect(name(card(status))).toContain("text-foreground");
  });

  test("the name alone on the first line, full width; space, machine and age under it; then what it said", () => {
    const markup = card("working", { machine: "build-box", pinned: true });
    const lines = /data-card-lines[^>]*>([\s\S]*)$/.exec(markup)?.[1] ?? "";
    const first = lines.slice(0, lines.indexOf("data-card-meta"));
    expect(first).toContain('title="deploy"');
    expect(first).not.toContain("data-card-where");
    expect(first).not.toContain("<time");
    expect(name(markup)).toContain("flex-1");
    expect(name(markup)).not.toMatch(/max-w-/);
    expect(lines.slice(lines.indexOf("data-card-meta"))).toMatch(/data-card-where[\s\S]*Pinned[\s\S]*<time/);
    // Space and machine are each their own part with its own tooltip, so each keeps a share of the line (#3078).
    expect(markup).toMatch(/data-card-where="true" data-floor="detail" title="website"/);
    expect(markup).toMatch(/data-card-where="true" data-floor="machine" title="build-box"/);
    expect(textOf(markup, "<time")).toBe("3m");
    expect(textOf(markup, "data-card-said")).toBe("Approve the production deploy");
    expect(classOf(markup, "data-card-said")).toContain("line-clamp-2");
  });

  test("with nothing said the space is drawn once, under the name, and an age under a minute reads now", () => {
    const markup = card("idle", { detail: "website", age: "<1m" });
    expect(textOf(markup, "data-card-said")).toBeNull();
    expect(textOf(markup, "data-card-where")).toBe("website");
    expect(textOf(markup, "<time")).toBe("now");
  });

  test("the tile carries the agent's mark, and a prompt glyph for an agent with none", () => {
    expect(card("working", { kind: "claude" })).toMatch(/data-card-tile[\s\S]*aria-label="Claude"/);
    expect(card("working")).toContain("&gt;_");
  });

  test("a sub-agent keeps the tree gutter left of its row, capped at the phone's two levels", () => {
    const markup = card("working", { depth: 3, guides: ["│", "│", "└"] });
    expect(markup).toContain('data-tree-guides="true" data-depth="2"');
  });
});
