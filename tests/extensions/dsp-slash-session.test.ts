import { afterEach, expect, mock, test } from "bun:test";
import type { DspNode } from "../../apps/web/src/dsp/document.ts";
import { cleanupHarnesses, createHarness, findOneByKind, type Harness } from "./dsp-harness.ts";

afterEach(cleanupHarnesses);

const first = { id: "user-first", type: "message", parentId: null, message: { role: "user", content: "first prompt" } };
const last = {
  id: "user-last",
  type: "message",
  parentId: first.id,
  message: { role: "user", content: [{ type: "text", text: "newer prompt" }] },
};
const leaf = {
  id: "assistant-leaf",
  type: "message",
  parentId: last.id,
  message: { role: "assistant", content: [{ type: "text", text: "current reply" }], stopReason: "stop" },
};
const branch = {
  id: "assistant-branch",
  type: "message",
  parentId: first.id,
  message: { role: "assistant", content: [{ type: "text", text: "branch reply" }], stopReason: "stop" },
};
const projectSession = {
  path: "/native sessions/local.jsonl",
  name: "Local estimate",
  firstMessage: "estimate the local work",
};
const otherSession = {
  path: "/other sessions/remote.jsonl",
  name: "Remote project",
  firstMessage: "review the remote work",
};

async function setup({ empty = false, settings = {} } = {}) {
  const state = {
    entries: empty ? [] : [first, last, leaf, branch],
    leafId: empty ? null : leaf.id,
    sessionId: "active-session",
    idle: true,
    project: empty ? [] : [projectSession],
    all: [otherSession],
  };
  const list = mock(async (_cwd: string, _sessionDir: string) => state.project);
  const listAll = mock(async () => state.all);
  const sessionManager = {
    getSessionId: () => state.sessionId,
    getSessionFile: () => "/active.jsonl",
    getSessionDir: () => "/test/sessions",
    getLeafId: () => state.leafId,
    getEntries: async () => state.entries,
    getEntry: async (id: string) => state.entries.find((entry) => entry.id === id),
    getTree: async () =>
      empty
        ? []
        : [
            {
              entry: first,
              children: [
                { entry: last, children: [{ entry: leaf, children: [] }] },
                { entry: branch, children: [], label: "alternate" },
              ],
            },
          ],
  };
  const methods = {
    navigateTree: mock(async (_id: string, _options?: unknown) => ({ cancelled: false })),
    fork: mock(async (_id: string, _options?: unknown) => ({ cancelled: false })),
    newSession: mock(async () => ({ cancelled: false })),
    switchSession: mock(async (_path: string) => ({ cancelled: false })),
  };
  const ctx = { cwd: "/test", sessionManager, isIdle: () => state.idle };
  const harness = await createHarness({
    exposeFocusedEditor: true,
    ctx,
    pi: { getSettings: () => settings, engine: { SessionManager: { list, listAll } } },
  });
  const command = required(harness.commands.get("doriterm-dsp"), "registered DSP command");
  return {
    harness,
    state,
    methods,
    list,
    listAll,
    run: (args: string) => command.handler(args, { ...ctx, ...methods }),
  };
}

function required<T>(value: T | undefined, label: string): T {
  if (value === undefined) throw new Error(`Missing ${label}`);
  return value;
}

function typeCommand(harness: Harness, text: string): void {
  harness.editor.setState(text, 0, text.length);
  harness.sendKey("\r");
}

async function waitCard(harness: Harness, previous?: DspNode): Promise<DspNode> {
  const root = await harness.waitFor((node) => {
    const card = findOneByKind(node, "card");
    return card !== undefined && card.id !== previous?.id;
  }, "session card");
  return required(findOneByKind(root, "card"), "card");
}

function picker(card: DspNode): DspNode {
  return required(findOneByKind(card, "list"), "picker list");
}

function hasNotice(root: DspNode, tone: "muted" | "warn"): boolean {
  return root.c.some(
    (section) => section.id === "main" && section.c.some((node) => node.k === "text" && node.p["tone"] === tone),
  );
}

function select(harness: Harness, list: DspNode, item: string): void {
  harness.sendEvent({ ev: "select", id: list.id, item });
}

function press(harness: Harness, card: DspNode, value: string): void {
  const buttons = required(findOneByKind(card, "buttons"), "buttons");
  const button = required(
    buttons.c.find((node) => {
      const actions = node.p["actions"];
      return (
        typeof actions === "object" && actions !== null && "click" in actions && actions.click === `session=${value}`
      );
    }),
    `button for ${value}`,
  );
  harness.sendEvent({ ev: "action", id: button.id, act: "session", value: "forged" });
  expect(harness.sent()).toEqual([]);
  harness.sendEvent({ ev: "action", id: button.id, act: "session", value });
}

const cases = [
  {
    command: "tree",
    verb: "tree",
    method: "navigateTree",
    args: [branch.id, { summarize: true, expectedLeafId: leaf.id }],
  },
  { command: "fork", verb: "fork", method: "fork", args: [last.id] },
  { command: "clone", verb: "clone", method: "fork", args: [leaf.id, { position: "at" }] },
  { command: "new", verb: "new", method: "newSession", args: [] },
  { command: "resume", verb: "resume", method: "switchSession", args: [projectSession.path] },
  { command: "sessions", verb: "resume", method: "switchSession", args: [projectSession.path] },
] as const;

async function choose(harness: Harness, command: (typeof cases)[number]["command"]): Promise<void> {
  typeCommand(harness, `/${command}`);
  if (command === "new" || command === "clone") {
    expect(harness.sent()).toHaveLength(1);
    return;
  }
  const card = await waitCard(harness);
  const list = picker(card);
  select(harness, list, "forged");
  expect(harness.sent()).toEqual([]);
  const row =
    command === "tree"
      ? list.c.find((item) => item.p["detail"] === "alternate · branch reply")
      : list.c.find((item) => item.p["label"] === (command === "fork" ? "newer prompt" : projectSession.name));
  select(harness, list, required(row, "matching entry from session data").id);
  if (command === "tree") {
    expect(list.c.find((item) => item.id === list.p["selected"])?.p["detail"]).toBe("current reply");
    expect(harness.sent()).toEqual([]);
    press(harness, await waitCard(harness, card), "summarize");
  } else if (command === "fork") {
    expect(list.c.map((item) => item.p["label"])).toEqual(["first prompt", "newer prompt"]);
    expect(list.p["selected"]).toBe(row?.id);
  }
}

function sentArgs(harness: Harness, verb: string): string {
  const sent = required(harness.sent()[0], "command dispatch");
  expect(harness.sent()).toEqual([{ text: sent.text, options: { expandPromptTemplates: true } }]);
  expect(sent.text).toMatch(new RegExp(`^/doriterm-dsp ${verb} \\S+$`));
  return sent.text.slice("/doriterm-dsp ".length);
}

for (const { command, verb, method, args } of cases) {
  test(`/${command} dispatches its action with a single-use ticket`, async () => {
    const { harness, run, methods } = await setup({ empty: command === "new" });
    await choose(harness, command);
    const dispatch = sentArgs(harness, verb);

    await run(`${verb} ${projectSession.path}`);
    await run(`${verb} ${last.id}`);
    for (const operation of Object.values(methods)) expect(operation).not.toHaveBeenCalled();
    if (command === "new" || command === "clone") {
      const root = await harness.waitFor((node) => hasNotice(node, "warn"), "forged-ticket warning flushed");
      expect(findOneByKind(root, "card")).toBeUndefined();
    }
    await run(dispatch);
    expect(methods[method].mock.calls).toEqual([[...args]]);

    await run(dispatch);
    expect(methods[method]).toHaveBeenCalledTimes(1);
    await harness.waitFor(
      (node) => findOneByKind(node, "card") === undefined && hasNotice(node, "muted"),
      "consumed picker replaced with outcome",
    );
  });

  test(`/${command} refuses to execute if a turn starts before the handler runs`, async () => {
    const { harness, state, run, methods } = await setup();
    await choose(harness, command);
    const ticket = sentArgs(harness, verb);

    state.idle = false;
    await run(ticket);
    for (const operation of Object.values(methods)) expect(operation).not.toHaveBeenCalled();
    await harness.waitFor(
      (node) => findOneByKind(node, "card") === undefined && hasNotice(node, "warn"),
      "busy warning and no picker",
    );
  });
}

for (const command of ["tree", "fork", "clone"] as const) {
  test(`/${command} renders a noninteractive notice when there is no target`, async () => {
    const { harness } = await setup({ empty: true });
    typeCommand(harness, `/${command}`);
    const root = await harness.waitFor((node) => hasNotice(node, "muted"), "empty session notice");
    expect(findOneByKind(root, "card")).toBeUndefined();
    expect(harness.sent()).toEqual([]);
  });
}

test("/tree picking the current leaf is a no-op", async () => {
  const { harness, methods } = await setup();
  typeCommand(harness, "/tree");
  const list = picker(await waitCard(harness));
  const current = required(
    list.c.find((row) => row.p["detail"] === "current reply"),
    "current leaf row",
  );
  select(harness, list, current.id);
  await harness.waitFor((node) => findOneByKind(node, "card") === undefined, "current leaf selection closes");
  expect(harness.sent()).toEqual([]);
  expect(methods.navigateTree).not.toHaveBeenCalled();
});

test("/tree rejects a previously offered branch if that entry no longer exists", async () => {
  const { harness, state, run, methods } = await setup();
  await choose(harness, "tree");
  state.entries = state.entries.filter((entry) => entry.id !== branch.id);
  await run(sentArgs(harness, "tree"));
  expect(methods.navigateTree).not.toHaveBeenCalled();
});

test("/tree honors the saved filter and skip-summary setting", async () => {
  const { harness, run, methods } = await setup({
    settings: { treeFilterMode: "user-only", branchSummary: { skipPrompt: true } },
  });
  typeCommand(harness, "/tree");
  const list = picker(await waitCard(harness));
  expect(list.c.map((row) => row.p["detail"])).toEqual(["first prompt", "newer prompt"]);
  select(harness, list, required(list.c[0], "first user message").id);
  await run(sentArgs(harness, "tree"));
  expect(methods.navigateTree.mock.calls).toEqual([[first.id, { summarize: false, expectedLeafId: leaf.id }]]);
});

test("/resume can browse all projects from an empty project and rejects a vanished session", async () => {
  const { harness, state, run, methods, list, listAll } = await setup({ empty: true });
  typeCommand(harness, "/resume");
  const local = await waitCard(harness);
  expect(list.mock.calls).toEqual([["/test", "/test/sessions"]]);
  expect(picker(local).c).toEqual([]);
  press(harness, local, "scope");
  const all = picker(await waitCard(harness, local));
  expect(listAll.mock.calls).toEqual([[]]);
  expect(all.c.map((item) => item.p["label"])).toEqual([otherSession.name]);
  expect(JSON.stringify(all)).not.toContain(otherSession.path);

  const remote = required(all.c[0], "session from another project");
  select(harness, all, remote.id);
  expect(harness.sent()[0]?.text).not.toContain(otherSession.path);
  state.all = [];
  await run(sentArgs(harness, "resume"));
  expect(listAll).toHaveBeenCalledTimes(2);
  expect(methods.switchSession).not.toHaveBeenCalled();
});

test("a slash command with arguments is left to the TUI", async () => {
  const { harness } = await setup();
  const text = "/tree main";
  harness.editor.setState(text, 0, text.length);
  const tui = mock(() => undefined);
  harness.sendKey("\r", tui);
  expect(tui).toHaveBeenCalledTimes(1);
  expect(harness.setEditorTextCalls()).toEqual([]);
  expect(harness.sent()).toEqual([]);
});

test("a picker card carries its heading in the prop the receiver draws", async () => {
  const { harness } = await setup();
  typeCommand(harness, "/tree");
  const card = await waitCard(harness);
  expect(card.p["head"]).toBe("Session tree");
});
