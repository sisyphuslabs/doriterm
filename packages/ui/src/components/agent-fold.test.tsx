import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentFold } from "./agent-fold.tsx";
import { AGENT_TREE_DISCLOSURE_PX, AGENT_TREE_GUIDE_PX, agentRowLead } from "./agent-tree-guides.tsx";

const noop = (): void => {};

const readAttr = (markup: string, attr: string): string | undefined =>
  new RegExp(`${attr}="([^"]*)"`).exec(markup)?.[1];

describe("agentRowLead", () => {
  test("a top-level row's fold sits in the fold column at the row's 8 px pad; a sub-agent's is centred on its guide", () => {
    expect(AGENT_TREE_GUIDE_PX).toBe(20);
    expect(AGENT_TREE_DISCLOSURE_PX).toBe(18);
    expect(agentRowLead(0, 3)).toBe(8);
    // Its guide runs at 8 + 18 + 20 per level above it + 12; the 18 px control is centred on it.
    expect(agentRowLead(1, 3)).toBe(29);
    expect(agentRowLead(2, 3)).toBe(49);
    expect(agentRowLead(3, 3)).toBe(69);
    expect(agentRowLead(4, 3)).toBe(69);
    expect(agentRowLead(3, 2)).toBe(49);
  });
});

describe("AgentFold accessible names and state", () => {
  test("open state sets aria-expanded=true and names the agent and child session count", () => {
    const one = renderToStaticMarkup(
      <AgentFold name="deploy" folded={false} count={1} blocked={0} urgency="working" onToggle={noop} />,
    );
    expect(readAttr(one, "aria-expanded")).toBe("true");
    expect(readAttr(one, "aria-disabled")).toBeUndefined();
    expect(readAttr(one, "aria-label")).toBe("Hide 1 child session of deploy");
    expect(one).not.toContain('aria-label="Needs you"');

    const many = renderToStaticMarkup(
      <AgentFold name="deploy" folded={false} count={3} blocked={1} urgency="blocked" onToggle={noop} />,
    );
    expect(readAttr(many, "aria-expanded")).toBe("true");
    expect(readAttr(many, "aria-label")).toBe("Hide 3 child sessions of deploy");
    expect(many).not.toContain('aria-label="Needs you"');
  });

  test("labeled phone pill renders child session(s) copy and disclosure aria-label", () => {
    const one = renderToStaticMarkup(
      <AgentFold name="deploy" folded={false} labeled count={1} blocked={0} urgency="idle" onToggle={noop} />,
    );
    expect(one).toContain(">1 child session<");
    expect(readAttr(one, "aria-label")).toBe("1 child session, expanded");
    expect(one).not.toMatch(/sub-agent/i);

    const four = renderToStaticMarkup(
      <AgentFold name="deploy" folded labeled count={4} blocked={2} urgency="blocked" onToggle={noop} />,
    );
    expect(four).toContain(">4 child sessions<");
    expect(readAttr(four, "aria-label")).toBe("4 child sessions, collapsed, 2 need you");
    expect(four).not.toMatch(/sub-agent/i);
  });

  test("folded state sets aria-expanded=false, renders the count, and shows the Needs you badge when blocked", () => {
    const plain = renderToStaticMarkup(
      <AgentFold name="tests" folded count={2} blocked={0} urgency="working" onToggle={noop} />,
    );
    expect(readAttr(plain, "aria-expanded")).toBe("false");
    expect(readAttr(plain, "aria-label")).toContain("tests");
    expect(readAttr(plain, "aria-label")).toContain("2");
    expect(plain).toContain(">2<");
    expect(plain).not.toContain('aria-label="Needs you"');

    const oneBlocked = renderToStaticMarkup(
      <AgentFold name="deploy" folded count={1} blocked={1} urgency="blocked" onToggle={noop} />,
    );
    expect(readAttr(oneBlocked, "aria-expanded")).toBe("false");
    expect(readAttr(oneBlocked, "aria-label")).toContain("deploy");
    expect(readAttr(oneBlocked, "aria-label")).toContain("1");
    expect(oneBlocked).toContain(">1<");
    expect(oneBlocked).toContain('role="img"');
    expect(oneBlocked).toContain('aria-label="Needs you"');

    const twoBlocked = renderToStaticMarkup(
      <AgentFold name="deploy" folded count={3} blocked={2} urgency="blocked" onToggle={noop} />,
    );
    expect(readAttr(twoBlocked, "aria-expanded")).toBe("false");
    expect(readAttr(twoBlocked, "aria-label")).toContain("deploy");
    expect(readAttr(twoBlocked, "aria-label")).toContain("3");
    expect(readAttr(twoBlocked, "aria-label")).toContain("2");
    expect(twoBlocked).toContain(">3<");
    expect(twoBlocked).toContain('role="img"');
    expect(twoBlocked).toContain('aria-label="Needs you"');
  });

  test("disabled state sets aria-disabled, uses muted tone, says so in a label of its own, and ignores clicks", () => {
    const markup = renderToStaticMarkup(
      <AgentFold name="deploy" folded={false} disabled count={2} blocked={0} urgency="working" onToggle={noop} />,
    );
    const enabled = renderToStaticMarkup(
      <AgentFold name="deploy" folded={false} count={2} blocked={0} urgency="working" onToggle={noop} />,
    );
    expect(readAttr(markup, "aria-expanded")).toBe("true");
    expect(readAttr(markup, "aria-disabled")).toBe("true");
    expect(readAttr(markup, "aria-label")).toContain("deploy");
    expect(readAttr(markup, "aria-label")).not.toBe(readAttr(enabled, "aria-label"));
    expect(readAttr(markup, "title")).toBe(readAttr(markup, "aria-label"));
    expect(readAttr(markup, "class")?.split(" ")).toContain("text-disabled-glyph");

    let toggles = 0;
    const onToggle = (): void => {
      toggles += 1;
    };
    const enabledProps = AgentFold({
      name: "deploy",
      folded: false,
      count: 2,
      blocked: 0,
      urgency: "working",
      onToggle,
    }).props as { readonly onClick?: () => void };
    enabledProps.onClick?.();
    expect(toggles).toBe(1);

    const disabledProps = AgentFold({
      name: "deploy",
      folded: false,
      disabled: true,
      count: 2,
      blocked: 0,
      urgency: "working",
      onToggle,
    }).props as { readonly onClick?: () => void };
    disabledProps.onClick?.();
    expect(toggles).toBe(1);
  });
});
