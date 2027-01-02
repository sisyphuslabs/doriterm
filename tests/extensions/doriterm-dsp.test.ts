import { afterAll, afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readExtensionSource } from "../../apps/host/src/skill/bundle-macro.ts";
import type { DspNode } from "../../apps/web/src/dsp/document.ts";
import { SUPPORTED_KINDS } from "../../apps/web/src/dsp/kinds.tsx";
import { DspSession } from "../../apps/web/src/dsp/session.ts";
import { type OmoAsked, OmoQuestion } from "./omo-question.ts";

const extensionDir = mkdtempSync(join(tmpdir(), "dh-dsp-ext-"));
for (const file of readExtensionSource("doriterm-dsp")) {
  const target = join(extensionDir, "ext", file.path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, file.text);
}
const piAiDir = join(extensionDir, "node_modules", "@earendil-works", "pi-ai");
mkdirSync(piAiDir, { recursive: true });
writeFileSync(
  join(piAiDir, "package.json"),
  JSON.stringify({ name: "@earendil-works/pi-ai", type: "module", main: "index.js" }),
);
writeFileSync(
  join(piAiDir, "index.js"),
  'export const getSupportedThinkingLevels = () => ["off", "low", "medium", "high"];\n',
);

const loaded = (await import(pathToFileURL(join(extensionDir, "ext", "index.ts")).href)) as {
  readonly default: (pi: unknown) => void;
};
const registerDoritermDsp = loaded.default;

afterAll(() => {
  rmSync(extensionDir, { recursive: true, force: true });
});

class FakeTuiEditor {
  #lines: string[] = [""];
  #line = 0;
  #col = 0;

  getText(): string {
    return this.#lines.join("\n");
  }

  getLines(): string[] {
    return [...this.#lines];
  }

  getCursor(): { line: number; col: number } {
    return { line: this.#line, col: this.#col };
  }

  setState(text: string, line: number, col: number): void {
    this.#lines = text.split("\n");
    this.#line = line;
    this.#col = col;
  }

  insert(chunk: string): void {
    const current = this.#lines[this.#line] ?? "";
    const before = current.slice(0, this.#col);
    const after = current.slice(this.#col);
    const parts = chunk.split("\n");
    if (parts.length === 1) {
      this.#lines[this.#line] = `${before}${chunk}${after}`;
      this.#col += chunk.length;
      return;
    }
    const last = parts[parts.length - 1] ?? "";
    this.#lines.splice(this.#line, 1, `${before}${parts[0] ?? ""}`, ...parts.slice(1, -1), `${last}${after}`);
    this.#line += parts.length - 1;
    this.#col = last.length;
  }

  moveLeft(): void {
    if (this.#col > 0) this.#col -= 1;
    else if (this.#line > 0) {
      this.#line -= 1;
      this.#col = (this.#lines[this.#line] ?? "").length;
    }
  }

  moveDown(): void {
    if (this.#line + 1 < this.#lines.length) {
      this.#line += 1;
      this.#col = Math.min(this.#col, (this.#lines[this.#line] ?? "").length);
    }
  }

  backspace(): void {
    if (this.#col > 0) {
      const current = this.#lines[this.#line] ?? "";
      this.#lines[this.#line] = current.slice(0, this.#col - 1) + current.slice(this.#col);
      this.#col -= 1;
    } else if (this.#line > 0) {
      const prev = this.#lines[this.#line - 1] ?? "";
      this.#lines.splice(this.#line - 1, 2, prev + (this.#lines[this.#line] ?? ""));
      this.#line -= 1;
      this.#col = prev.length;
    }
  }
}

interface Harness {
  readonly editor: FakeTuiEditor;
  readonly sendKey: (raw: string, applyToEditor?: () => void) => void;
  readonly sendEvent: (event: Record<string, unknown>) => void;
  readonly waitForEditor: (
    predicate: (props: Record<string, unknown>) => boolean,
    label: string,
  ) => Promise<Record<string, unknown>>;
  readonly fire: (event: string, payload: Record<string, unknown>) => Promise<void>;
  readonly fireBusEvent: (name: string, payload: unknown) => void;
  readonly root: () => DspNode | undefined;
  readonly waitFor: (predicate: (root: DspNode) => boolean, label: string) => Promise<DspNode>;
  readonly setEditorTextCalls: () => readonly string[];
  /** What omo's own view was told to say. */
  readonly notices: () => readonly string[];
  readonly setFocused: (component: unknown) => void;
  /** The view goes away: no frame is answered any more. */
  readonly stopAnswering: () => void;
  readonly answerAgain: () => void;
  /** The page is loaded anew: it asks for the surface, and its line stands still before it draws it. */
  readonly loadedAnew: () => void;
  /** The next frame the extension writes. */
  readonly frameSent: () => Promise<void>;
}

function findNode(node: DspNode, id: string): Record<string, unknown> | undefined {
  if (node.id === id) return node.p;
  for (const child of node.c) {
    const hit = findNode(child, id);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

function findAllNodes(node: DspNode, predicate: (candidate: DspNode) => boolean): DspNode[] {
  const hits = predicate(node) ? [node] : [];
  for (const child of node.c) hits.push(...findAllNodes(child, predicate));
  return hits;
}

function findOneByKind(node: DspNode, kind: string): DspNode | undefined {
  if (node.k === kind) return node;
  for (const child of node.c) {
    const hit = findOneByKind(child, kind);
    if (hit !== undefined) return hit;
  }
  return undefined;
}

async function openMenu(harness: Harness, token: string): Promise<DspNode> {
  for (const char of token) harness.sendKey(char, () => harness.editor.insert(char));
  return harness.waitFor((node) => findOneByKind(node, "slashMenu") !== undefined, `the menu opens on ${token}`);
}

/** The shape of omo's own question widget that the extension reads before it types into it. */
class FakeQuestionWidget {
  readonly keys: string[] = [];
  readonly state: {
    focus: string;
    request: { requestId: string; questions: { options: { label: string }[] }[] };
  };
  readonly openOwnAnswer = (): undefined => undefined;
  readonly clickOption = (): undefined => undefined;

  constructor(requestId: string, labels: readonly string[], focus = "options") {
    this.state = { focus, request: { requestId, questions: [{ options: labels.map((label) => ({ label })) }] } };
  }

  handleInput(data: string): void {
    this.keys.push(data);
  }
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

async function createHarness(options: {
  readonly exposeFocusedEditor: boolean;
  readonly goalStoreFile?: string;
  readonly commands?: readonly { name: string; description: string }[];
  readonly focused?: unknown;
  /** The page said hello, and its line stood still before it answered a single frame. */
  readonly neverAnswered?: boolean;
  /** Runs after the extension registers and before its dock opens, with the bus and the session's own events. */
  readonly beforeStart?: (
    fireBusEvent: (name: string, payload: unknown) => void,
    fire: (event: string, payload: Record<string, unknown>) => Promise<void>,
  ) => void | Promise<void>;
}): Promise<Harness> {
  const editor = new FakeTuiEditor();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const busHandlers = new Map<string, (event: unknown) => void>();
  const setEditorTextCalls: string[] = [];
  const notices: string[] = [];
  let inputListener: ((data: string) => unknown) | null = null;
  let focused: unknown = options.focused ?? editor;
  let answering = true;
  let acking = options.neverAnswered !== true;
  let onFrame: (() => void) | undefined;

  const session = new DspSession(
    {
      reply: (bytes) => {
        const said = decoder.decode(bytes);
        if (answering && (acking || !said.includes('"ev":"ack"'))) inputListener?.(said);
      },
      size: () => ({ cols: 80, cellWidth: 8, cellHeight: 17 }),
      dark: () => true,
      line: () => 0,
      dropped: () => undefined,
    },
    SUPPORTED_KINDS,
  );

  registerDoritermDsp({
    on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(event, handler),
    events: {
      on: (name: string, handler: (event: unknown) => void) => {
        busHandlers.set(name, handler);
        return () => busHandlers.delete(name);
      },
    },
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    setModel: async () => true,
    setThinkingLevel: () => undefined,
    getCommands: () => options.commands ?? [],
  });

  const ctx = {
    mode: "tui",
    cwd: "/tmp",
    scopedModels: [],
    modelRegistry: { getAvailable: () => [], find: () => undefined },
    getContextUsage: () => undefined,
    sessionManager: { getEntries: () => [] },
    ...(options.goalStoreFile === undefined ? {} : { goalStoreFile: options.goalStoreFile }),
    ui: {
      getEditorText: () => editor.getText(),
      setEditorText: (text: string) => setEditorTextCalls.push(text),
      notify: (text: string) => notices.push(text),
      onTerminalInput: (handler: (data: string) => unknown) => {
        inputListener = handler;
        return () => {
          if (inputListener === handler) inputListener = null;
        };
      },
      setWidget: (_name: string, factory: (tui: unknown) => unknown) => {
        factory({
          terminal: {
            write: (data: string) => {
              session.read(encoder.encode(data));
              if (data.includes("_dsp;f;")) onFrame?.();
            },
          },
          ...(options.exposeFocusedEditor ? { getFocusedComponent: () => focused } : {}),
        });
      },
    },
  };

  const root = (): DspNode | undefined => session.getSnapshot().surface?.root;

  const waitFor = (predicate: (node: DspNode) => boolean, label: string): Promise<DspNode> => {
    const current = root();
    if (current !== undefined && predicate(current)) return Promise.resolve(current);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error(`Timed out waiting for the surface (${label}); last root: ${JSON.stringify(root())}`));
      }, 1000);
      const unsubscribe = session.subscribe(() => {
        const next = root();
        if (next !== undefined && predicate(next)) {
          clearTimeout(timer);
          unsubscribe();
          resolve(next);
        }
      });
    });
  };

  const editorProps = (): Record<string, unknown> | undefined => {
    const current = root();
    return current === undefined ? undefined : findNode(current, "dock/editor");
  };

  const waitForEditor = (
    predicate: (props: Record<string, unknown>) => boolean,
    label: string,
  ): Promise<Record<string, unknown>> => {
    const current = editorProps();
    if (current !== undefined && predicate(current)) return Promise.resolve(current);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        unsubscribe();
        reject(new Error(`Timed out waiting for dock/editor (${label}); last props: ${JSON.stringify(editorProps())}`));
      }, 1000);
      const unsubscribe = session.subscribe(() => {
        const next = editorProps();
        if (next !== undefined && predicate(next)) {
          clearTimeout(timer);
          unsubscribe();
          resolve(next);
        }
      });
    });
  };

  await options.beforeStart?.(
    (name, payload) => busHandlers.get(name)?.(payload),
    async (event, payload) => handlers.get(event)?.(payload, ctx),
  );
  const onStart = handlers.get("session_start");
  if (onStart === undefined) throw new Error("session_start handler was not registered");
  await onStart({}, ctx);
  await waitForEditor((props) => props["role"] === "omo.composer", "initial composer open");

  cleanups.push(async () => {
    await handlers.get("session_shutdown")?.({}, ctx);
  });

  return {
    editor,
    sendKey: (raw, applyToEditor) => {
      if (inputListener?.(raw) === undefined) applyToEditor?.();
    },
    sendEvent: (event) => session.event("omo", event),
    waitForEditor,
    fire: async (event, payload) => {
      await handlers.get(event)?.(payload, ctx);
    },
    fireBusEvent: (name, payload) => busHandlers.get(name)?.(payload),
    root,
    waitFor,
    setEditorTextCalls: () => [...setEditorTextCalls],
    notices: () => [...notices],
    setFocused: (component) => {
      focused = component;
    },
    stopAnswering: () => {
      answering = false;
    },
    loadedAnew: () => {
      answering = true;
      acking = false;
      session.event("omo", { ev: "gone", ids: ["omo"] });
      answering = false;
    },
    answerAgain: () => {
      answering = true;
      acking = true;
    },
    frameSent: () => new Promise((resolve) => (onFrame = resolve)),
  };
}

describe("doriterm-dsp editor cursor tracking", () => {
  test("tracks exact cursor through arrow moves, middle edits, backspace, Hangul commits, and multiline text", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.sendKey("hello", () => harness.editor.insert("hello"));
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 5, "type hello");

    harness.sendKey("\u001b[D", () => harness.editor.moveLeft());
    harness.sendKey("\u001b[D", () => harness.editor.moveLeft());
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 3, "move left twice");

    harness.sendKey("X", () => harness.editor.insert("X"));
    await harness.waitForEditor((p) => p["text"] === "helXlo" && p["cursor"] === 4, "insert X in middle");

    harness.sendKey("\u007f", () => harness.editor.backspace());
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 3, "backspace in middle");

    harness.sendKey("한", () => harness.editor.insert("한"));
    const afterHangul = await harness.waitForEditor(
      (p) => p["text"] === "hel한lo" && p["cursor"] === 4,
      "commit Hangul in middle",
    );
    expect(afterHangul).toMatchObject({ text: "hel한lo", cursor: 4 });

    harness.sendKey("\n", () => harness.editor.setState("ab\ncd", 0, 1));
    await harness.waitForEditor((p) => p["text"] === "ab\ncd" && p["cursor"] === 1, "multiline line 0 col 1");

    harness.sendKey("\u001b[B", () => harness.editor.moveDown());
    await harness.waitForEditor((p) => p["text"] === "ab\ncd" && p["cursor"] === 4, "multiline line 1 col 1");
  });

  test("falls back to keystroke and diff cursor tracking when focused component exposes no getCursor", async () => {
    const harness = await createHarness({ exposeFocusedEditor: false });

    harness.sendKey("hello", () => harness.editor.insert("hello"));
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 5, "type hello fallback");

    harness.sendKey("\u001b[D", () => harness.editor.moveLeft());
    harness.sendKey("\u001b[D", () => harness.editor.moveLeft());
    await harness.waitForEditor((p) => p["text"] === "hello" && p["cursor"] === 3, "left twice fallback");

    harness.sendKey("\u007f", () => harness.editor.backspace());
    await harness.waitForEditor((p) => p["text"] === "helo" && p["cursor"] === 2, "backspace repeated l fallback");

    harness.sendKey("한", () => harness.editor.insert("한"));
    await harness.waitForEditor((p) => p["text"] === "he한lo" && p["cursor"] === 3, "commit Hangul fallback");
  });

  test("marks the composer unfocused while the model picker is open and restores focus when closed", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.sendEvent({ ev: "toggle", id: "dock/bar/model", open: true });
    await harness.waitForEditor((p) => p["focused"] === false, "composer unfocused while picker open");

    harness.sendKey("\u001b");
    await harness.waitForEditor((p) => p["focused"] === true, "composer focused again after Escape");
  });
});

const runningCalls = (root: Parameters<typeof findAllNodes>[0]) =>
  findAllNodes(root, ({ p }) => p["status"] === "running" && "target" in p);

describe("doriterm-dsp turn and goal lifecycle", () => {
  test("a second assistant message in the same turn (a tool-using reply) gets its own id and is not dropped", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    await harness.fire("message_start", { message: { role: "user", content: "fix the bug" } });
    await harness.fire("message_start", { message: { role: "assistant", content: "" } });
    await harness.fire("message_end", { message: { role: "assistant", content: "let me check the file" } });
    await harness.fire("tool_execution_start", { toolCallId: "c1", toolName: "read", args: { path: "/tmp/x" } });
    await harness.fire("tool_execution_end", { toolCallId: "c1", isError: false, result: { content: "ok" } });
    await harness.fire("message_start", { message: { role: "assistant", content: "" } });
    await harness.fire("message_end", { message: { role: "assistant", content: "fixed it" } });

    const root = await harness.waitFor(
      (node) => findAllNodes(node, (candidate) => candidate.p["chatPart"] === "reply").length === 2,
      "two assistant replies in one turn",
    );
    const replies = findAllNodes(root, (candidate) => candidate.p["chatPart"] === "reply");
    expect(new Set(replies.map((reply) => reply.id)).size).toBe(2);
    const texts = replies.map((reply) => findNode(reply, `${reply.id}/t`)?.["text"]);
    expect(texts).toEqual(["let me check the file", "fixed it"]);
  });

  test("a tool call sends its path whole with the file name beside it, and a command without one", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const path = `/tmp/${"deep/".repeat(30)}file.ts`;

    await harness.fire("message_start", { message: { role: "user", content: "look" } });
    await harness.fire("tool_execution_start", { toolCallId: "c1", toolName: "read", args: { path } });
    await harness.fire("tool_execution_start", { toolCallId: "c2", toolName: "edit", args: { path, edits: [] } });
    await harness.fire("tool_execution_start", { toolCallId: "c3", toolName: "write", args: { path, content: "" } });
    await harness.fire("tool_execution_start", { toolCallId: "c4", toolName: "read", args: { path: "file.ts" } });
    await harness.fire("tool_execution_start", { toolCallId: "c5", toolName: "bash", args: { command: "ls /tmp/x" } });

    const root = await harness.waitFor((node) => runningCalls(node).length === 5, "five running tool calls");
    expect(runningCalls(root).map(({ p }) => [p["target"], p["targetShort"]])).toEqual([
      [path, "file.ts"],
      [path, "file.ts"],
      [path, "file.ts"],
      ["file.ts", undefined],
      ["ls /tmp/x", undefined],
    ]);
  });

  test("the Goal badge's node carries the objective only while the goal is active, and disappears once it completes", async () => {
    const goalFile = join(mkdtempSync(join(tmpdir(), "dh-dsp-goal-")), "goal.json");
    writeFileSync(goalFile, JSON.stringify({ goal: { status: "active", objective: "Ship the thing\nmore detail" } }));
    const harness = await createHarness({ exposeFocusedEditor: true, goalStoreFile: goalFile });

    await harness.fire("message_start", { message: { role: "user", content: "go" } });
    await harness.fire("message_start", { message: { role: "assistant", content: "" } });
    await harness.fire("message_end", { message: { role: "assistant", content: "on it" } });

    const activeRoot = await harness.waitFor(
      (node) => findNode(node, "dock/goal") !== undefined,
      "goal badge present while active",
    );
    expect(findNode(activeRoot, "dock/goal")?.["text"]).toBe("Ship the thing");

    writeFileSync(goalFile, JSON.stringify({ goal: { status: "complete", objective: "Ship the thing\nmore detail" } }));
    await harness.fire("model_select", {});
    await harness.waitFor((node) => findNode(node, "dock/goal") === undefined, "goal badge gone once complete");
  });
});

interface ActivityRow {
  readonly id: string;
  readonly group: string;
  readonly kind: string;
  readonly label: string;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly persistent?: boolean;
  readonly paused?: boolean;
  readonly deadline?: number;
}

interface ActivityProps {
  readonly count: number;
  readonly items: readonly ActivityRow[];
  readonly more: Readonly<Record<string, number>>;
}

const activityOf = (harness: Harness): ActivityProps | undefined => {
  const root = harness.root();
  const props = root === undefined ? undefined : findNode(root, "dock/activity");
  return props as unknown as ActivityProps | undefined;
};

const waitForActivity = async (
  harness: Harness,
  predicate: (props: ActivityProps) => boolean,
  label: string,
): Promise<ActivityProps> => {
  await harness.waitFor((node) => {
    const props = findNode(node, "dock/activity");
    return props !== undefined && predicate(props as unknown as ActivityProps);
  }, label);
  return activityOf(harness) as ActivityProps;
};

/** One `wake_source_state` snapshot, shaped as omo's bus sends it. */
const wake = (
  source: string,
  items: readonly { id: string; description: string; startedAtMs: number }[],
  activeCount: number = items.length,
) => ({ source, ...(source === "senpi-task" ? { kind: "children" } : {}), activeCount, items });

const monitors = (
  list: readonly {
    id: string;
    description: string;
    startedAtMs: number;
    persistent: boolean;
    paused?: boolean;
    deadlineMs?: number;
  }[],
) => ({
  activeCount: list.length,
  monitors: list.map((monitor) => ({
    paused: false,
    command: "sleep 1",
    filter: "^READY$",
    deadlineMs: null,
    fireCount: 0,
    lastFiredAtMs: null,
    ...monitor,
  })),
});

const outcomeRows = (root: DspNode, prefix: string): DspNode[] =>
  findAllNodes(
    root,
    (node) =>
      node.k === "row" && node.c.some((child) => child.k === "text" && String(child.p["text"]).startsWith(prefix)),
  );

const customMessage = (customType: string, fields: Record<string, unknown>) => ({
  message: { role: "custom", customType, ...fields },
});

describe("doriterm-dsp activity badge", () => {
  afterEach(() => jest.useRealTimers());

  test("a background task keeps counting after its own tool call ended, and is never counted twice", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const args = { description: "probe subagent", run_in_background: true };

    await harness.fire("tool_execution_start", { toolCallId: "call1", toolName: "task", args });
    await harness.fire("tool_execution_end", { toolCallId: "call1", isError: false, result: { content: "started" } });
    expect(activityOf(harness)).toBeUndefined();

    harness.fireBusEvent(
      "wake_source_state",
      wake("senpi-task", [{ id: "st_01a2a179", description: "probe subagent", startedAtMs: 1_798_005_435_104 }]),
    );
    const running = await waitForActivity(harness, (props) => props.count === 1, "the child counts once");
    expect(running.items).toEqual([
      {
        id: "task:st_01a2a179",
        group: "subagents",
        kind: "task",
        label: "probe subagent",
        startedAt: 1_798_005_435_104,
      },
    ]);

    await harness.fire("tool_execution_start", { toolCallId: "call2", toolName: "task", args });
    await harness.fire("tool_execution_end", { toolCallId: "call2", isError: false, result: { content: "started" } });
    harness.fireBusEvent(
      "wake_source_state",
      wake("senpi-task", [{ id: "st_01a2a179", description: "probe subagent", startedAtMs: 1_798_005_435_104 }]),
    );
    expect(activityOf(harness)?.count).toBe(1);
  });

  test("a foreground task counts from its tool call to its end, then lingers as ended", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    await harness.fire("tool_execution_start", {
      toolCallId: "c1",
      toolName: "task",
      args: { description: "fix the bug" },
    });
    await harness.fire("tool_execution_start", {
      toolCallId: "c2",
      toolName: "TaskCreate",
      args: { content: "write tests" },
    });
    await harness.fire("tool_execution_start", { toolCallId: "c3", toolName: "task_output", args: {} });

    const running = await waitForActivity(harness, (props) => props.count === 1, "only the real spawn counts");
    expect(running.items).toMatchObject([{ id: "task:c1", group: "subagents", label: "fix the bug" }]);
    expect(running.items[0]?.endedAt).toBeUndefined();

    await harness.fire("tool_execution_end", { toolCallId: "c1", isError: false, result: { content: "done" } });
    const ended = await waitForActivity(harness, (props) => props.count === 0, "the count drops once it ends");
    expect(ended.items).toMatchObject([{ id: "task:c1", endedAt: expect.any(Number) }]);
  });

  test("every source of running work is counted in its own group, and the sources that hold no work are ignored", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const startedAtMs = 1_798_005_435_104;

    harness.fireBusEvent(
      "wake_source_state",
      wake("senpi-task", [{ id: "st_1", description: "probe subagent", startedAtMs }]),
    );
    harness.fireBusEvent(
      "wake_source_state",
      wake("terminal-background-sessions", [{ id: "bash_1", description: "probe background bash", startedAtMs }]),
    );
    harness.fireBusEvent(
      "wake_source_state",
      wake("senpi-codemode", [{ id: "toolu_1", description: "detached cell probe", startedAtMs }]),
    );
    harness.fireBusEvent(
      "terminal_monitor_state",
      monitors([
        {
          id: "bash_2",
          description: "probe monitor",
          startedAtMs,
          persistent: false,
          deadlineMs: startedAtMs + 300_000,
        },
        { id: "bash_4", description: "standing watch", startedAtMs, persistent: true, paused: true },
      ]),
    );
    harness.fireBusEvent(
      "wake_source_state",
      wake("terminal-monitors", [{ id: "bash_2", description: "x", startedAtMs }]),
    );
    harness.fireBusEvent("wake_source_state", wake("omo-wake-queue", [], 7));
    harness.fireBusEvent("wake_source_state", { source: "senpi-task", kind: "channels", activeCount: 9, items: [] });
    harness.fireBusEvent("wake_source_state", { source: "senpi-codemode", activeCount: "many" });
    harness.fireBusEvent("terminal_monitor_state", "garbage");

    const props = await waitForActivity(harness, (candidate) => candidate.count === 5, "five pieces of work");
    expect(props.items).toEqual([
      { id: "task:st_1", group: "subagents", kind: "task", label: "probe subagent", startedAt: startedAtMs },
      { id: "bash:bash_1", group: "background", kind: "bash", label: "probe background bash", startedAt: startedAtMs },
      { id: "eval:toolu_1", group: "background", kind: "eval", label: "detached cell probe", startedAt: startedAtMs },
      {
        id: "monitor:bash_2",
        group: "monitors",
        kind: "monitor",
        label: "probe monitor",
        startedAt: startedAtMs,
        persistent: false,
        paused: false,
        deadline: startedAtMs + 300_000,
      },
      {
        id: "monitor:bash_4",
        group: "monitors",
        kind: "monitor",
        label: "standing watch",
        startedAt: startedAtMs,
        persistent: true,
        paused: true,
      },
    ]);
    expect(props.more).toEqual({ subagents: 0, background: 0, monitors: 0 });
  });

  test("a count larger than the items listed (capped, or absent) shows the rest as more", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const startedAtMs = 1_798_005_435_104;

    harness.fireBusEvent(
      "wake_source_state",
      wake("terminal-background-sessions", [{ id: "bash_1", description: "first", startedAtMs }], 40),
    );
    harness.fireBusEvent("wake_source_state", { source: "senpi-task", kind: "children", activeCount: 3 });

    const props = await waitForActivity(
      harness,
      (candidate) => candidate.count === 43,
      "the authoritative counts add up",
    );
    expect(props.items.map((item) => item.id)).toEqual(["bash:bash_1"]);
    expect(props.more).toEqual({ subagents: 3, background: 39, monitors: 0 });
  });

  test("agent_end clears a foreground task that never ended, and leaves the work the bus reports", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    await harness.fire("tool_execution_start", {
      toolCallId: "c1",
      toolName: "task",
      args: { description: "abandoned" },
    });
    harness.fireBusEvent(
      "wake_source_state",
      wake("senpi-task", [{ id: "st_1", description: "background child", startedAtMs: 1_798_005_435_104 }]),
    );
    await waitForActivity(harness, (props) => props.count === 2, "a foreground and a background subagent");

    await harness.fire("agent_end", {});
    const props = await waitForActivity(harness, (candidate) => candidate.count === 1, "the abandoned one is gone");
    expect(props.items.map((item) => item.id)).toEqual(["task:st_1"]);
  });

  test("work the bus reported before the session started is on the badge once the dock opens", async () => {
    const harness = await createHarness({
      exposeFocusedEditor: true,
      beforeStart: (fireBusEvent) =>
        fireBusEvent(
          "wake_source_state",
          wake("terminal-background-sessions", [
            { id: "bash_1", description: "early", startedAtMs: 1_798_005_435_104 },
          ]),
        ),
    });

    await waitForActivity(harness, (props) => props.count === 1, "the early snapshot is shown");
  });

  test("a foreground task aborted before the dock opened is not on the badge once it opens", async () => {
    const harness = await createHarness({
      exposeFocusedEditor: true,
      beforeStart: async (fireBusEvent, fire) => {
        await fire("tool_execution_start", {
          toolCallId: "c1",
          toolName: "task",
          args: { description: "abandoned" },
        });
        await fire("agent_end", {});
        fireBusEvent(
          "wake_source_state",
          wake("senpi-task", [{ id: "st_1", description: "background child", startedAtMs: 1_798_005_435_104 }]),
        );
      },
    });

    const props = await waitForActivity(harness, (candidate) => candidate.count > 0, "the badge is shown");
    expect(props.count).toBe(1);
    expect(props.items.map((item) => item.id)).toEqual(["task:st_1"]);
  });

  test("session_shutdown clears a lingering item's timer", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    jest.useFakeTimers();

    harness.fireBusEvent(
      "wake_source_state",
      wake("terminal-background-sessions", [{ id: "bash_1", description: "probe", startedAtMs: Date.now() }]),
    );
    harness.fireBusEvent("wake_source_state", wake("terminal-background-sessions", []));
    expect(jest.getTimerCount()).toBeGreaterThan(0);

    await harness.fire("session_shutdown", {});
    jest.advanceTimersByTime(10_000);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("a detached eval cell that ended adds a line with its label", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    harness.fireBusEvent(
      "wake_source_state",
      wake("senpi-codemode", [{ id: "toolu_1", description: "read the logs", startedAtMs: Date.now() - 5000 }]),
    );
    harness.fireBusEvent("wake_source_state", wake("senpi-codemode", []));
    await harness.fire(
      "message_start",
      customMessage("senpi-codemode:notification", {
        content: "<system-reminder>Detached eval cell toolu_1 (js) completed.\n(no output)\n</system-reminder>",
      }),
    );
    const prefix = "Eval cell: read the logs - completed - ";
    await harness.waitFor((node) => outcomeRows(node, prefix).length === 1, "the eval cell's outcome line");
  });

  test("a background bash that exits non-zero adds a failure line, with its label and how long it ran", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    await harness.fire("message_start", { message: { role: "user", content: "run the tests" } });
    harness.fireBusEvent(
      "wake_source_state",
      wake("terminal-background-sessions", [{ id: "bash_3", description: "npm test", startedAtMs: Date.now() - 5000 }]),
    );
    harness.fireBusEvent("wake_source_state", wake("terminal-background-sessions", []));

    await harness.fire(
      "message_start",
      customMessage("senpi-terminal:notification", {
        content:
          "<system-reminder>Background terminal session bash_3 finished: exited_3 (exit code 3).</system-reminder>",
      }),
    );
    const root = await harness.waitFor(
      (node) => outcomeRows(node, "Background bash: npm test").length === 1,
      "the failure line",
    );
    const [row] = outcomeRows(root, "Background bash: npm test");
    expect(row?.c[0]).toMatchObject({ k: "icon", p: { name: "x-circle", tone: "error" } });
    expect(row?.c[1]?.p["text"]).toMatch(/^Background bash: npm test - exit 3 - [45]s$/);
    expect(row?.c[1]?.p["tone"]).toBe("error");
    const [turn] = findAllNodes(root, (node) => node.k === "turn");
    expect(turn?.c.map((child) => child.id)).toContain(row?.id);
  });

  test("a bash that exits 0 is a success line, and one the bus never showed is labeled by its id", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    await harness.fire(
      "message_start",
      customMessage("senpi-terminal:notification", {
        content:
          "<system-reminder>Background terminal session bash_1 finished: completed (exit code 0).\nFinal output:\nok</system-reminder>",
      }),
    );
    const root = await harness.waitFor(
      (node) => outcomeRows(node, "Background bash: bash_1").length === 1,
      "success line",
    );
    const [row] = outcomeRows(root, "Background bash: bash_1");
    expect(row?.c[0]).toMatchObject({ p: { name: "check", tone: "success" } });
    expect(row?.c[1]?.p["text"]).toBe("Background bash: bash_1 - exit 0");
  });

  test("subagent outcomes are told by their status: only completed is a success, an unknown one is shown as given", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    await harness.fire(
      "message_start",
      customMessage("omo-senpi:wake", {
        details: {
          producerDetails: [
            {
              customType: "senpi-task.completion",
              details: [
                { task_id: "st_1", name: "audit", status: "completed" },
                { task_id: "st_2", name: "build", status: "failed" },
                { task_id: "st_3", name: "poll", status: "paused-for-review" },
              ],
            },
            { customType: "something-else", details: [{ task_id: "st_4", name: "no", status: "completed" }] },
          ],
        },
      }),
    );
    const root = await harness.waitFor((node) => outcomeRows(node, "Subagent:").length === 3, "three subagent lines");
    const looks = outcomeRows(root, "Subagent:").map((row) => ({
      text: row.c[1]?.p["text"],
      icon: row.c[0]?.p["name"],
    }));
    expect(looks).toEqual([
      { text: "Subagent: audit - completed", icon: "check" },
      { text: "Subagent: build - failed", icon: "x-circle" },
      { text: "Subagent: poll - paused-for-review", icon: "info" },
    ]);
  });

  test("a monitor notification adds a line only when it says the watch ended", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const startedAtMs = Date.now() - 2000;
    harness.fireBusEvent(
      "terminal_monitor_state",
      monitors([{ id: "bash_2", description: "probe monitor", startedAtMs, persistent: false }]),
    );

    await harness.fire(
      "message_start",
      customMessage("senpi-monitor:notification", {
        details: { monitors: [{ id: "bash_2", description: "probe monitor", eventCount: 1, kinds: ["line"] }] },
      }),
    );
    await harness.fire("message_start", customMessage("other:notification", { content: "nothing" }));
    expect(outcomeRows(harness.root() as DspNode, "Monitor:")).toHaveLength(0);

    await harness.fire(
      "message_start",
      customMessage("senpi-monitor:notification", {
        details: {
          monitors: [{ id: "bash_2", description: "probe monitor", eventCount: 3, kinds: ["line", "summary"] }],
        },
      }),
    );
    const root = await harness.waitFor((node) => outcomeRows(node, "Monitor:").length === 1, "the monitor's end");
    const [row] = outcomeRows(root, "Monitor:");
    expect(row?.c[1]?.p["text"]).toBe("Monitor: probe monitor - ended");
    expect(row?.c[0]).toMatchObject({ p: { name: "info", tone: "dim" } });
  });
});

describe("doriterm-dsp live TUI<->Native toggle handshake", () => {
  afterEach(() => jest.useRealTimers());

  test("a hello that goes unanswered retries on an interval, and stops once the client finally replies", async () => {
    jest.useFakeTimers();
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
    const writes: string[] = [];
    let inputListener: ((data: string) => unknown) | null = null;

    registerDoritermDsp({
      on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(event, handler),
      events: { on: () => () => undefined },
      exec: async () => ({ code: 1, stdout: "", stderr: "" }),
      setModel: async () => true,
      setThinkingLevel: () => undefined,
    });

    const ctx = {
      mode: "tui",
      cwd: "/tmp",
      scopedModels: [],
      modelRegistry: { getAvailable: () => [], find: () => undefined },
      getContextUsage: () => undefined,
      sessionManager: { getEntries: () => [] },
      ui: {
        getEditorText: () => "",
        setEditorText: () => undefined,
        onTerminalInput: (handler: (data: string) => unknown) => {
          inputListener = handler;
          return () => undefined;
        },
        setWidget: (_name: string, factory: (tui: unknown) => unknown) => {
          factory({ terminal: { write: (data: string) => writes.push(data) } });
        },
      },
    };

    const onStart = handlers.get("session_start");
    if (onStart === undefined) throw new Error("session_start handler was not registered");
    await onStart({}, ctx);

    const helloWrites = () => writes.filter((write) => write.includes('"q":"hello"')).length;
    expect(helloWrites()).toBe(1);

    jest.advanceTimersByTime(2000);
    expect(helloWrites()).toBe(2);
    jest.advanceTimersByTime(2000);
    expect(helloWrites()).toBe(3);

    const ESC = "\u001b";
    // A terminal answers ESC[c even when it ignores the hello, and that answer goes on to omo as input.
    expect(writes.filter((write) => write.includes(`${ESC}[c`))).toHaveLength(1);
    const ST = `${ESC}\\`;
    const APC = `${ESC}_dsp`;
    inputListener?.(`${APC};r;${JSON.stringify({ r: "hello", v: 1 })}${ST}`);

    jest.advanceTimersByTime(10_000);
    expect(helloWrites()).toBe(3);
  });

  test("session_shutdown clears a still-pending hello retry so it never fires after shutdown", async () => {
    jest.useFakeTimers();
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
    const writes: string[] = [];

    registerDoritermDsp({
      on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(event, handler),
      events: { on: () => () => undefined },
      exec: async () => ({ code: 1, stdout: "", stderr: "" }),
      setModel: async () => true,
      setThinkingLevel: () => undefined,
    });

    const ctx = {
      mode: "tui",
      cwd: "/tmp",
      scopedModels: [],
      modelRegistry: { getAvailable: () => [], find: () => undefined },
      getContextUsage: () => undefined,
      sessionManager: { getEntries: () => [] },
      ui: {
        getEditorText: () => "",
        setEditorText: () => undefined,
        onTerminalInput: () => () => undefined,
        setWidget: (_name: string, factory: (tui: unknown) => unknown) => {
          factory({ terminal: { write: (data: string) => writes.push(data) } });
        },
      },
    };

    const onStart = handlers.get("session_start");
    const onShutdown = handlers.get("session_shutdown");
    if (onStart === undefined || onShutdown === undefined) {
      throw new Error("session_start or session_shutdown handler was not registered");
    }
    await onStart({}, ctx);

    const helloWrites = () => writes.filter((write) => write.includes('"q":"hello"')).length;
    expect(helloWrites()).toBe(1);

    // The hello never gets answered in this test, so the retry is still pending when shutdown runs.
    await onShutdown({}, ctx);
    jest.advanceTimersByTime(10_000);
    expect(helloWrites()).toBe(1);
  });
});

interface Link {
  readonly fire: (event: string, payload?: Record<string, unknown>) => Promise<void>;
  readonly session: DspSession;
  /** The terminal's answers the extension has not been given yet, oldest first. */
  readonly answers: string[];
  readonly deliver: (count?: number) => void;
  readonly textOps: () => unknown[];
  readonly closed: () => boolean;
}

/** The extension joined to a real terminal session whose answers wait until the test delivers them. */
async function openLink(): Promise<Link> {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const writes: string[] = [];
  const answers: string[] = [];
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let inputListener: ((data: string) => unknown) | null = null;
  const session = new DspSession(
    {
      reply: (bytes) => answers.push(decoder.decode(bytes)),
      size: () => ({ cols: 80, cellWidth: 8, cellHeight: 17 }),
      dark: () => true,
      line: () => 0,
    },
    SUPPORTED_KINDS,
  );
  registerDoritermDsp({
    on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => handlers.set(event, handler),
    events: { on: () => () => undefined },
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    setModel: async () => true,
    setThinkingLevel: () => undefined,
    getCommands: () => [],
  });
  const ctx = {
    mode: "tui",
    cwd: "/tmp",
    scopedModels: [],
    modelRegistry: { getAvailable: () => [], find: () => undefined },
    getContextUsage: () => undefined,
    sessionManager: { getEntries: () => [] },
    ui: {
      getEditorText: () => "",
      setEditorText: () => undefined,
      onTerminalInput: (handler: (data: string) => unknown) => {
        inputListener = handler;
        return () => undefined;
      },
      setWidget: (_name: string, factory: (tui: unknown) => unknown) => {
        factory({
          terminal: {
            write: (data: string) => {
              writes.push(data);
              session.read(encoder.encode(data));
            },
          },
        });
      },
    },
  };
  const deliver = (count = answers.length): void => {
    for (const answer of answers.splice(0, count)) inputListener?.(answer);
  };
  const fire = async (event: string, payload: Record<string, unknown> = {}): Promise<void> => {
    await handlers.get(event)?.(payload, ctx);
  };
  await fire("session_start");
  const opened = new Promise<void>((resolve) => {
    const unsubscribe = session.subscribe(() => {
      if (session.getSnapshot().surface === null) return;
      unsubscribe();
      resolve();
    });
  });
  deliver();
  await opened;
  return {
    fire,
    session,
    answers,
    deliver,
    textOps: () =>
      writes
        .filter((write) => write.startsWith("\u001b_dsp;f;"))
        .flatMap((write) => (JSON.parse(write.slice("\u001b_dsp;f;".length, -2)) as { ops: unknown[][] }).ops)
        .filter((op) => op[0] === "text"),
    closed: () => writes.some((write) => write.startsWith("\u001b_dsp;x;")),
  };
}

const drawn = (link: Link): string => JSON.stringify(link.session.getSnapshot().surface?.root);
const say = (link: Link, content: string): Promise<void> =>
  link.fire("message_update", { message: { role: "assistant", content } });

describe("doriterm-dsp frame flow", () => {
  const FRAME_MS = 24;
  const ACK_TIMEOUT_MS = 1500;
  const answerFrames = (link: Link): void => {
    jest.advanceTimersByTime(FRAME_MS);
    link.deliver();
  };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test("an answer to a frame that timed out does not end the wait for the frame after it", async () => {
    const link = await openLink();
    jest.advanceTimersByTime(FRAME_MS);
    expect(link.answers).toHaveLength(1);
    await link.fire("message_start", { message: { role: "user", content: "go" } });
    jest.advanceTimersByTime(ACK_TIMEOUT_MS + FRAME_MS);
    expect(link.answers).toHaveLength(2);

    jest.useRealTimers();
    const shutdown = link.fire("session_shutdown");
    link.deliver(1);
    await new Promise((resolve) => setImmediate(resolve));
    expect(link.closed()).toBe(false);
    link.deliver();
    await shutdown;
    expect(link.closed()).toBe(true);
  });

  test("streamed text sends only what was added, and rewritten text is sent whole", async () => {
    const link = await openLink();
    await link.fire("message_start", { message: { role: "assistant", content: "" } });
    answerFrames(link);
    await say(link, "Hello");
    answerFrames(link);
    await say(link, "Hello, wo");
    await say(link, "Hello, world");
    answerFrames(link);
    await say(link, "Hello, world");
    answerFrames(link);
    await say(link, "Bye");
    await say(link, "Bye now");
    answerFrames(link);

    const id = expect.any(String);
    expect(link.textOps()).toEqual([
      ["text", id, "append", "Hello"],
      ["text", id, "append", ", world"],
      ["text", id, "replace", "Bye now"],
    ]);
    expect(drawn(link)).toContain('"text":"Bye now"');
    await link.fire("session_shutdown");
  });

  test("a terminal that lost the surface gets the whole text again before anything is appended to it", async () => {
    const link = await openLink();
    await link.fire("message_start", { message: { role: "assistant", content: "" } });
    await say(link, "one");
    answerFrames(link);
    link.session.reset();
    await say(link, "one two");
    jest.advanceTimersByTime(ACK_TIMEOUT_MS + FRAME_MS);
    link.deliver();
    await say(link, "one two three");
    answerFrames(link);
    answerFrames(link);
    expect(drawn(link)).toContain('"text":"one two three"');
    await link.fire("session_shutdown");
  });
});

describe("doriterm-dsp slash-command popups", () => {
  test("/model, once the composer holds exactly that text with no menu open, opens the dock's model picker", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.editor.setState("/model", 0, 6);
    harness.sendKey("\r", () => harness.editor.insert("\n"));
    await harness.waitFor((node) => findNode(node, "dock/bar/model")?.["open"] === true, "model picker opens");
    expect(harness.setEditorTextCalls()).toContain("");
  });

  test("/thinking, once the composer holds exactly that text with no menu open, opens the dock's think picker", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.editor.setState("/thinking", 0, 9);
    harness.sendKey("\r", () => harness.editor.insert("\n"));
    await harness.waitFor((node) => findNode(node, "dock/bar/think")?.["open"] === true, "think picker opens");
    expect(harness.setEditorTextCalls()).toContain("");
  });

  test("/thinking can reopen the think picker after the client closed it once", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.editor.setState("/thinking", 0, 9);
    harness.sendKey("\r", () => harness.editor.insert("\n"));
    await harness.waitFor((node) => findNode(node, "dock/bar/think")?.["open"] === true, "think picker opens");

    // The client sends this same toggle event when a pick, or an outside click, closes the picker (controls/select.tsx).
    harness.sendEvent({ ev: "toggle", id: "dock/bar/think", open: false });
    await harness.waitFor((node) => findNode(node, "dock/bar/think")?.["open"] === false, "think picker closes");

    harness.editor.setState("/thinking", 0, 9);
    harness.sendKey("\r", () => harness.editor.insert("\n"));
    await harness.waitFor((node) => findNode(node, "dock/bar/think")?.["open"] === true, "think picker reopens");
  });

  test("a message that names an Object.prototype property is sent as a real message, not swallowed as a redirect", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    for (const text of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      harness.editor.setState(text, 0, text.length);
      harness.sendKey("\r", () => harness.editor.insert("\n"));
    }

    expect(findNode(harness.root() as DspNode, "dock/bar/model")?.["open"]).not.toBe(true);
    expect(findNode(harness.root() as DspNode, "dock/bar/think")?.["open"]).not.toBe(true);
    expect(harness.setEditorTextCalls()).not.toContain("");
  });

  test("an ordinary message ending in Enter is left alone (not treated as a slash popup)", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.sendKey("hello", () => harness.editor.insert("hello"));
    await harness.waitForEditor((p) => p["text"] === "hello", "typed hello");
    harness.sendKey("\r", () => harness.editor.insert("\n"));

    expect(findNode(harness.root() as DspNode, "dock/bar/model")?.["open"]).not.toBe(true);
    expect(findNode(harness.root() as DspNode, "dock/bar/think")?.["open"]).not.toBe(true);
  });
});

describe("doriterm-dsp tok/s meter", () => {
  // The extension's tps gate is pure Date.now() arithmetic, not a setTimeout - stubbing Date.now directly lets this
  // test move virtual time for that arithmetic while the extension's own real setTimeout-based wire/ack flush (which
  // harness.waitFor already knows how to await elsewhere in this file) keeps running on the real clock unmodified.
  let realDateNow: () => number;
  let fakeNow: number;

  afterEach(() => {
    if (realDateNow !== undefined) Date.now = realDateNow;
  });

  test("a streaming update never touches the dock's tok/s text; only the message finishing does", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    realDateNow = Date.now;
    fakeNow = realDateNow();
    Date.now = () => fakeNow;

    await harness.fire("message_start", { message: { role: "user", content: "go" } });
    await harness.fire("message_start", { message: { role: "assistant", content: "" } });

    await harness.waitFor((node) => findNode(node, "dock/bar/tps/t") !== undefined, "tps text mounted");
    const tpsText = () => findNode(harness.root() as DspNode, "dock/bar/tps/t")?.["text"];
    expect(tpsText()).toBe("- tok/s");

    // A live update with a low written/seconds ratio used to dip the displayed value toward 0 before it climbed
    // back; now message_update never writes tps at all, so the text stays exactly as it was.
    await harness.fire("message_update", {
      message: { role: "assistant", content: "a", usage: { output: 2 } },
    });
    expect(tpsText()).toBe("- tok/s");

    // message_end only sets tps once seconds > 0.2 has genuinely elapsed since streamStart - that gate is itself
    // part of the behavior under test, so this moves Date.now() past it instead of guessing at real elapsed time.
    fakeNow += 300;
    await harness.fire("message_end", {
      message: { role: "assistant", content: "a whole reply", usage: { output: 120 } },
    });
    await harness.waitFor((node) => findNode(node, "dock/bar/tps/t")?.["text"] !== "- tok/s", "a final tok/s shows");
    const firstFinal = tpsText();
    expect(firstFinal).not.toBe("- tok/s");

    // A second turn's own early, low-ratio update must not dip the dock away from the first turn's final value.
    // streamStart latches on the FIRST message_update of a turn, so an initial chunk sets it, then moving Date.now()
    // 600ms before the next chunk is what actually crosses the old code's own seconds > 0.5 gate.
    await harness.fire("message_start", { message: { role: "user", content: "go again" } });
    await harness.fire("message_start", { message: { role: "assistant", content: "" } });
    await harness.fire("message_update", {
      message: { role: "assistant", content: "b", usage: { output: 0 } },
    });
    fakeNow += 600;
    await harness.fire("message_update", {
      message: { role: "assistant", content: "b", usage: { output: 1 } },
    });
    // There is no further state transition to await for "no dip happened" directly, so this fires one more, clearly
    // marked update and waits for its own content to land - the extension flushes every queued write through one
    // ordered pipe, so once this marker is visible, an earlier dip (if any) must already have landed too.
    await harness.fire("message_update", {
      message: { role: "assistant", content: "tps-marker", usage: { output: 1 } },
    });
    await harness.waitFor((node) => JSON.stringify(node).includes("tps-marker"), "the marker content lands");
    expect(tpsText()).toBe(firstFinal);
  });
});

async function askQuestions(
  harness: Harness,
  requestId: string,
  questions: Record<string, unknown>[],
): Promise<string> {
  harness.fireBusEvent("ask-user:asked", { request: { requestId, questions } });
  const withQuestions = await harness.waitFor(
    (node) => findOneByKind(node, "questions") !== undefined,
    "the pending question card is mounted",
  );
  const id = findOneByKind(withQuestions, "questions")?.id;
  if (id === undefined) throw new Error("questions node was not found");
  return id;
}

describe("doriterm-dsp pending questions", () => {
  const pickAorB = { id: "q0", question: "Pick A or B", options: [{ label: "A" }, { label: "B" }] };
  const pickCorD = { id: "q1", question: "Pick C or D", options: [{ label: "C" }, { label: "D" }] };

  test("a lone single-select answer is typed into omo's question widget as its choice number, and the card clears on close", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const widget = new FakeQuestionWidget("r1", ["A", "B"]);
    harness.setFocused(widget);
    const id = await askQuestions(harness, "r1", [pickAorB]);

    harness.sendEvent({ ev: "change", id, item: "q0", value: "B" });
    harness.sendEvent({ ev: "action", id, act: "submit", value: { q0: "B" } });

    // First omo's own marker moves to the choice, then its number answers.
    expect(widget.keys).toEqual(["j", "2"]);
    expect(harness.setEditorTextCalls()).toEqual(["B", ""]);

    harness.fireBusEvent("ask-user:closed", { requestId: "r1" });
    await harness.waitFor(
      (node) => findOneByKind(node, "questions") === undefined,
      "the question card is removed once the request closes",
    );
  });

  test("two questions answered B and D are never typed: omo would receive a pick nobody made, so both stay in the composer", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const widget = new FakeQuestionWidget("r2", ["A", "B"]);
    harness.setFocused(widget);
    const id = await askQuestions(harness, "r2", [pickAorB, pickCorD]);

    harness.sendEvent({ ev: "change", id, item: "q0", value: "B" });
    harness.sendEvent({ ev: "change", id, item: "q1", value: "D" });
    harness.sendEvent({ ev: "action", id, act: "submit", value: { q0: "B", q1: "D" } });

    expect(widget.keys).toEqual([]);
    expect(harness.setEditorTextCalls()).toEqual(["B", "B, D", "B, D"]);
  });

  test("a multi-select answer is never typed and stays in the composer", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const widget = new FakeQuestionWidget("r3", ["A", "B"]);
    harness.setFocused(widget);
    const id = await askQuestions(harness, "r3", [{ ...pickAorB, multiSelect: true }]);

    harness.sendEvent({ ev: "action", id, act: "submit", value: { q0: ["A", "B"] } });

    expect(widget.keys).toEqual([]);
    expect(harness.setEditorTextCalls()).toEqual(["A, B"]);
  });

  const notThisQuestion: ReadonlyArray<[string, () => FakeQuestionWidget | undefined]> = [
    ["the focus is on something else", () => undefined],
    ["the widget waits on another request", () => new FakeQuestionWidget("other", ["A", "B"])],
    ["the widget offers other choices", () => new FakeQuestionWidget("r4", ["A", "C"])],
    ["the widget offers the choices in another order", () => new FakeQuestionWidget("r4", ["B", "A"])],
    ["the user is typing an answer of their own", () => new FakeQuestionWidget("r4", ["A", "B"], "ownAnswer")],
  ];

  for (const [label, widgetFor] of notThisQuestion) {
    test(`nothing is typed and the answer stays in the composer when ${label}`, async () => {
      const harness = await createHarness({ exposeFocusedEditor: true });
      const widget = widgetFor();
      if (widget !== undefined) harness.setFocused(widget);
      const id = await askQuestions(harness, "r4", [pickAorB]);

      harness.sendEvent({ ev: "change", id, item: "q0", value: "B" });
      harness.sendEvent({ ev: "action", id, act: "submit", value: { q0: "B" } });

      expect(widget?.keys ?? []).toEqual([]);
      expect(harness.setEditorTextCalls()).toEqual(["B", "B"]);
    });
  }
});

/** The line stands still: a frame goes out, and nothing answers it. */
const stands = async (harness: Harness): Promise<void> => {
  harness.stopAnswering();
  const sent = harness.frameSent();
  await harness.fire("tool_execution_start", { toolCallId: crypto.randomUUID(), toolName: "read", args: {} });
  await sent;
};

/** The line is back: the page answers all it missed. */
const back = (harness: Harness): void => {
  harness.answerAgain();
  harness.sendEvent({ ev: "ack", s: 1_000_000 });
};

/** The line stands still from here on; the clock then stands where the test puts it, in seconds from now. */
const silence = async (harness: Harness) => {
  const now = Date.now();
  await stands(harness);
  const clock = spyOn(Date, "now").mockReturnValue(now);
  cleanups.push(async () => {
    clock.mockRestore();
    // The session's end waits for the answer to the frame in flight.
    back(harness);
  });
  return (seconds: number) => clock.mockReturnValue(now + seconds * 1000);
};

describe("the answer omo receives from a question drawn natively (#5503)", () => {
  const ENTER = "\r";
  const ESC = "\u001b";
  const UP = "\u001b[A";
  const DOWN = "\u001b[B";
  const BACKSPACE = "\u007f";
  const one = { id: "db", question: "Which database?", options: [{ label: "production" }, { label: "local" }] };
  const two = { id: "when", question: "When?", options: [{ label: "now" }, { label: "tonight" }] };
  type Questions = OmoAsked["questions"];
  /**
   * A pick on the card (`!label`, or `!question=label`), its Submit, a wait until the page marks a choice (`?label`), or a
   * key as omo's terminal input gets it.
   */
  type Step = string;
  const SUBMIT = "!!submit";

  const ask = async (questions: Questions, request: Partial<OmoAsked> = {}) => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    const asked = { requestId: "r1", waitForAnswer: true, questions, ...request };
    const omo = new OmoQuestion(asked);
    harness.setFocused(omo);
    harness.fireBusEvent("ask-user:asked", { request: asked });
    const card = async () =>
      findOneByKind(
        await harness.waitFor((node) => findOneByKind(node, "questions") !== undefined, "the card"),
        "questions",
      );
    const id = (await card())?.id ?? "";
    const answers: Record<string, unknown> = {};
    const marked = async (label: string | undefined) => {
      const shows = (node: DspNode): boolean =>
        Object.is((findOneByKind(node, "questions")?.p["answers"] as Record<string, unknown>)?.["db"], label);
      await harness.waitFor(shows, `the card marks ${String(label)}`);
    };
    const step = async (each: Step): Promise<void> => {
      if (each.startsWith("?")) await marked(each.slice(1));
      else if (each === SUBMIT) harness.sendEvent({ ev: "action", id, act: "submit", value: answers });
      else if (each.startsWith("!")) {
        const [item, label] = each.includes("=") ? each.slice(1).split("=") : [questions[0]?.id, each.slice(1)];
        const multi = questions.find((question) => question.id === item)?.multiSelect === true;
        const value = multi ? label?.split("+") : label;
        answers[item ?? ""] = value;
        harness.sendEvent({ ev: "change", id, item, value });
      } else harness.sendKey(each, () => omo.received ?? omo.handleInput(each));
      await Promise.resolve();
    };
    const run = (steps: readonly Step[]) =>
      steps.reduce<Promise<void>>((before, each) => before.then(() => step(each)), Promise.resolve());
    const note = async (text: string) => {
      const says = (node: DspNode): boolean => String(findNode(node, "dock/question")?.["text"] ?? "").includes(text);
      await harness.waitFor(says, `the page says "${text}"`);
    };
    return { harness, omo, run, note, marked };
  };

  const answered: ReadonlyArray<[string, readonly Step[], string]> = [
    ["the picked second choice, by Enter", ["!local", ENTER], "db=local"],
    ["the picked first choice, by Enter", ["!production", ENTER], "db=production"],
    ["the last of three picks", ["!local", "!production", "!local", "?local", ENTER], "db=local"],
    ["the pick, with Ctrl+Enter", ["!local", "\u001b[13;5u"], "db=local"],
    ["the pick, with the numpad's Enter", ["!local", "\u001b[57414u"], "db=local"],
    ["the pick, when Space was pressed beside it", ["!local", " ", ENTER], "db=local"],
    ["the pick, when Tab was pressed beside it", ["!local", "\t", ENTER], "db=local"],
    ["the pick, when c was pressed beside it", ["!local", "c", ENTER], "db=local"],
    ["the choice the arrows marked", ["!production", DOWN, "?local", ENTER], "db=local"],
    ["the choice the arrows marked with no pick before", [DOWN, DOWN, "?local", ENTER], "db=local"],
    ["the choice an arrow marked from below", [UP, UP, "?production", ENTER], "db=production"],
    ["the number pressed, at once, as the card shows it", ["2"], "db=local"],
    ["the choice Space marked", [" ", "?production", ENTER], "db=production"],
    ["the pick, sent by the card's Submit", ["!local", SUBMIT], "db=local"],
    ["an own answer as typed", ["m", "y", " ", "d", "b", ENTER], "db=my db"],
    ["a pick made after an own answer was begun", ["m", "y", "!local", ENTER], "db=local"],
    ["an own answer typed after a pick", ["!local", "m", "y", ENTER], "db=my"],
    ["the pick made after Esc left an own answer", ["m", "y", ESC, "!local", ENTER], "db=local"],
  ];
  for (const [label, steps, received] of answered) {
    test(`is ${label}`, async () => {
      const { omo, run, harness } = await ask([one]);
      await run(steps);
      expect(omo.received).toBe(received);
      // Nothing of the answer stays behind for the next Enter to send as a message.
      expect(harness.setEditorTextCalls().at(-1) ?? "").toBe("");
    });
  }

  const unsent: ReadonlyArray<[string, Questions, readonly Step[], string]> = [
    ["no choice is picked", [one], [ENTER], "no choice is picked"],
    ["no choice is picked, however often Enter comes", [one], [ENTER, ENTER, ENTER], "no choice is picked"],
    ["an arrow's mark is not on the page yet", [one], [DOWN, ENTER], "the choice changed"],
    ["Space's mark is not on the page yet", [one], [" ", ENTER], "the choice changed"],
    ["the pick changed and no page shows it yet", [one], ["!local", "!production", ENTER], "the choice changed"],
    ["the pick was taken back", [one], ["!local", BACKSPACE, ENTER], "no choice is picked"],
    ["the own answer is empty", [one], ["m", BACKSPACE, ENTER], "own answer is empty"],
    ["Submit comes without a pick", [one], [SUBMIT], "no choice is picked"],
    ["there are two questions", [one, two], ["!db=local", "!when=tonight", ENTER, ENTER, ENTER], "several answers"],
    ["there are two questions and numbers are pressed", [one, two], ["1", "1", ENTER, ENTER], "several answers"],
    ["there are two questions and only a number is pressed", [one, two], ["1"], "several answers"],
    ["there are two questions, by Submit", [one, two], ["!db=local", "!when=tonight", SUBMIT], "several answers"],
    ["several may be chosen", [{ ...one, multiSelect: true }], ["!local", ENTER, "\t", ENTER], "several answers"],
  ];
  for (const [label, questions, steps, why] of unsent) {
    test(`is none, and the page says why, when ${label}`, async () => {
      const { omo, run, note, harness } = await ask(questions);
      await run(steps);
      expect(omo.received).toBeUndefined();
      // Nothing waits in omo's widget either: a timeout or Esc would report it.
      expect(omo.draft()).toBe("");
      await note(why);
      if (steps.at(-1) !== SUBMIT) expect(harness.notices().at(-1)).toContain(why);
    });
  }

  test("two questions: Esc leaves omo's question with no answer nobody chose, and the picks stand in the composer", async () => {
    const { omo, run, harness } = await ask([one, two]);
    await run(["!db=local", "!when=tonight", "1", ENTER, ESC]);
    expect(omo.received).toBe("cancelled");
    expect(harness.setEditorTextCalls().at(-1)).toBe("local, tonight");
  });

  test("what another device picks last is marked on every card and is what Enter sends", async () => {
    const { omo, run, marked } = await ask([one]);
    await run(["!production", "!local"]);
    await marked("local");
    // omo's own marker stands there too, for a device that shows omo's cells.
    expect(omo.state.highlightIndex).toBe(1);
    await run([ENTER]);
    expect(omo.received).toBe("db=local");
  });

  test("a half-typed message is back in the composer after the answer, and after the question closed without one", async () => {
    const { harness, run } = await ask([one]);
    harness.editor.insert("fix the te");
    await run(["!local", ENTER]);
    expect(harness.setEditorTextCalls()).toEqual(["local", "fix the te"]);

    const second = await ask([one]);
    second.harness.editor.insert("fix the te");
    await second.run(["!local"]);
    second.harness.fireBusEvent("ask-user:closed", { requestId: "r1" });
    expect(second.harness.setEditorTextCalls()).toEqual(["local", "fix the te"]);
  });

  test("text pasted into an own answer stands in the composer before Enter sends it", async () => {
    const { harness, run, omo } = await ask([one]);
    await run(["m"]);
    await run(["\u001b[200~pasted\u001b[201~"]);
    expect(harness.setEditorTextCalls().at(-1)).toContain("pasted");
    expect(omo.received).toBeUndefined();
  });

  test("an own answer stands in the composer while it is typed, and no choice stays marked beside it", async () => {
    const { run, marked, note, harness } = await ask([one]);
    await run(["!local", "m", "y"]);
    await marked(undefined);
    await note("Your own answer");
    expect(harness.notices()).toEqual([]);
    expect(harness.setEditorTextCalls().at(-1)).toBe("my");
  });

  test("another question that takes omo's widget is not answered by the pick made for the first", async () => {
    const { harness, run, note } = await ask([one]);
    await run(["!local"]);
    const other = { ...one, id: "delete", options: [{ label: "delete all" }, { label: "keep" }] };
    const next = new OmoQuestion({ requestId: "r2", questions: [other] });
    harness.setFocused(next);
    harness.sendKey(ENTER, () => next.handleInput(ENTER));
    expect(next.received).toBeUndefined();
    await note("not on the screen yet");
    await harness.waitFor(
      (node) => findAllNodes(node, (each) => each.k === "questions").length === 2,
      "the other question has a card too",
    );
  });

  test("a card that offers other choices than omo's widget answers nothing and says so", async () => {
    const { harness, run, note } = await ask([one]);
    await run(["!local"]);
    const changed = { ...one, options: [{ label: "local" }, { label: "production" }] };
    const omo = new OmoQuestion({ requestId: "r1", questions: [changed] });
    harness.setFocused(omo);
    harness.sendKey(ENTER, () => omo.handleInput(ENTER));
    harness.sendKey("2", () => omo.handleInput("2"));
    expect(omo.received).toBeUndefined();
    await note("does not match");
  });

  test("a waiting question in a widget this side cannot read takes no Enter, and its Esc still works", async () => {
    const { harness, note } = await ask([one]);
    const keys: string[] = [];
    harness.setFocused({ handleInput: () => undefined });
    harness.sendKey(ENTER, () => keys.push(ENTER));
    harness.sendKey(ESC, () => keys.push(ESC));
    expect(keys).toEqual([ESC]);
    await note("does not match");

    // Nor on a line that stood still; 2 s later nobody draws the card.
    const clock = await silence(harness);
    clock(12);
    harness.sendKey(ENTER, () => keys.push(ENTER));
    expect(keys).toEqual([ESC]);
    clock(14);
    harness.sendKey(ENTER, () => keys.push(ENTER));
    expect(keys).toEqual([ESC, ENTER]);
  });

  test("Enter in the composer is untouched while a question waits that does not hold the keyboard", async () => {
    const { harness, run } = await ask([one], { waitForAnswer: false });
    harness.setFocused(harness.editor);
    const keys: string[] = [];
    await run(["!local"]);
    harness.sendKey(ENTER, () => keys.push(ENTER));
    expect(keys).toEqual([ENTER]);
    expect(harness.setEditorTextCalls()).toEqual(["local"]);
  });

  test("a question asked before the surface was open gets its card, and Enter alone does not answer it", async () => {
    const omo = new OmoQuestion({ requestId: "r1", waitForAnswer: true, questions: [one] });
    const harness = await createHarness({ exposeFocusedEditor: true, focused: omo });
    await harness.waitFor((node) => findOneByKind(node, "questions") !== undefined, "the waiting question's card");
    harness.sendKey(ENTER, () => omo.handleInput(ENTER));
    expect(omo.received).toBeUndefined();
  });

  // Keys pressed while a line stands still arrive together, before the page's answers to the frames it missed.
  const stood: ReadonlyArray<[string, readonly Step[], readonly Step[], number, string]> = [
    ["Enter with no pick, after 8 s", [], [ENTER], 8, "no choice is picked"],
    ["Enter with no pick", [], [ENTER], 12, "stood still"],
    ["Enter twice with no pick", [], [ENTER, ENTER], 12, "stood still"],
    ["Down and Enter with no pick", [], [DOWN, ENTER], 12, "stood still"],
    ["Down, Down and Enter twice", [], [DOWN, DOWN, ENTER, ENTER], 12, "stood still"],
    ["Enter with the second picked", ["!local", "?local"], [ENTER], 12, "stood still"],
    ["Down and Enter with the first picked", ["!production", "?production"], [DOWN, ENTER], 12, "stood still"],
    ["a letter and Enter", [], ["y", ENTER], 12, "stood still"],
  ];
  for (const [label, before, keys, seconds, why] of stood) {
    test(`is none after ${label} on a line that stood still for ${seconds} s`, async () => {
      const { harness, omo, run } = await ask([one]);
      await run(before);
      (await silence(harness))(seconds);
      await run(keys);
      expect(omo.received).toBeUndefined();
      expect(harness.notices().at(-1)).toContain(why);
    });
  }

  test("a line that stood still keeps the pick, and Enter sends it once the page answers again", async () => {
    const { harness, omo, run } = await ask([one]);
    await run(["!local", "?local"]);
    const clock = await silence(harness);
    clock(12);
    await run([ENTER]);
    const heard = harness.frameSent();
    harness.answerAgain();
    await heard;
    await run([ENTER]);
    expect(omo.received).toBe("db=local");
  });

  test("a number pressed while the line stood still answers with that number, as the card shows it", async () => {
    const { harness, omo, run } = await ask([one]);
    (await silence(harness))(12);
    await run(["2"]);
    expect(omo.received).toBe("db=local");
  });

  test("2 s after the first key with no answer nobody draws the card, and omo's own marker rules", async () => {
    const { harness, omo, run, marked } = await ask([one]);
    const clock = await silence(harness);
    clock(60);
    await run([ENTER]);
    clock(61.9);
    await run([ENTER]);
    expect(omo.received).toBeUndefined();
    clock(62);
    await run([DOWN]);
    expect(omo.state.highlightIndex).toBe(1);
    // A view that comes back finds omo's marker on the card.
    await harness.frameSent();
    await marked("local");
    await run([ENTER]);
    expect(omo.received).toBe("db=local");
  });

  // Whatever comes between two silences, the second is judged by itself.
  const between: ReadonlyArray<[string, readonly Step[], string, (harness: Harness) => void]> = [
    ["nothing", [ENTER], "stood still", back],
    ["nothing, and no key in the first", [], "stood still", back],
    [
      "a key",
      [ENTER],
      "stood still",
      (harness) => {
        back(harness);
        harness.sendKey("\t");
      },
    ],
    ["the page loaded anew, not drawn yet", [ENTER], "not on the screen yet", (harness) => harness.loadedAnew()],
  ];
  for (const [label, first, why, happens] of between) {
    test(`is none after Enter in a second silence, with ${label} between the two`, async () => {
      const { harness, omo, run } = await ask([one]);
      const clock = await silence(harness);
      clock(12);
      await run(first);
      happens(harness);
      clock(60);
      await stands(harness);
      clock(75);
      await run([ENTER]);
      expect(omo.received).toBeUndefined();
      expect(harness.notices().at(-1)).toContain(why);
    });
  }

  test("is none after Enter in a silence at the next question, when the first was refused once and then clicked", async () => {
    const { harness, omo, run } = await ask([one]);
    const clock = await silence(harness);
    clock(12);
    await run([ENTER]);
    back(harness);
    await run(["!local", "?local", SUBMIT]);
    expect(omo.received).toBe("db=local");
    harness.fireBusEvent("ask-user:closed", { requestId: "r1" });

    clock(600);
    const asked = { requestId: "r2", waitForAnswer: true, questions: [two] };
    const next = new OmoQuestion(asked);
    harness.setFocused(next);
    harness.fireBusEvent("ask-user:asked", { request: asked });
    await harness.waitFor((node) => JSON.stringify(node).includes("tonight"), "the second card");
    await stands(harness);
    clock(612);
    harness.sendKey(ENTER, () => next.handleInput(ENTER));
    expect(next.received).toBeUndefined();
  });

  /** A question omo asks while the line already stands still: no page has drawn it when the keys come. */
  const askedUnseen = async (seconds: number, options: { readonly neverAnswered?: boolean } = {}) => {
    const harness = await createHarness({ exposeFocusedEditor: true, ...options });
    const clock = await silence(harness);
    const asked = { requestId: "r1", waitForAnswer: true, questions: [one] };
    const omo = new OmoQuestion(asked);
    harness.setFocused(omo);
    harness.fireBusEvent("ask-user:asked", { request: asked });
    clock(seconds);
    const press = (keys: readonly string[]): void => {
      for (const key of keys) harness.sendKey(key, () => omo.received ?? omo.handleInput(key));
    };
    return { harness, omo, press, clock };
  };
  for (const seconds of [5, 12])
    for (const keys of [[ENTER], ["2"], ["2", " ", "f"], ["g", "o", ENTER], [DOWN, ENTER]])
      test(`is none after ${JSON.stringify(keys)} at a question no page has drawn yet, ${seconds} s into a silence`, async () => {
        const { harness, omo, press } = await askedUnseen(seconds);
        press(keys);
        expect(omo.received).toBeUndefined();
        expect(harness.notices().at(-1)).toContain("not on the screen yet");
      });

  test("a question asked in a silence is answered as any other once the page has drawn it", async () => {
    const { harness, omo, press } = await askedUnseen(12);
    press(["2"]);
    back(harness);
    await harness.waitFor((node) => findOneByKind(node, "questions") !== undefined, "the card");
    press(["2"]);
    expect(omo.received).toBe("db=local");
  });

  test("people who went over to omo's own cells are refused once in a silence, not at each question", async () => {
    const { harness, omo, press, clock } = await askedUnseen(60);
    press([ENTER]);
    expect(omo.received).toBeUndefined();
    clock(63);
    press([DOWN, ENTER]);
    expect(omo.received).toBe("db=local");
    harness.fireBusEvent("ask-user:closed", { requestId: "r1" });

    clock(600);
    const asked = { requestId: "r2", waitForAnswer: true, questions: [two] };
    const next = new OmoQuestion(asked);
    harness.setFocused(next);
    harness.fireBusEvent("ask-user:asked", { request: asked });
    harness.sendKey(ENTER, () => next.handleInput(ENTER));
    expect(next.received).toBe("when=now");
  });

  test("in a session no page ever answered, everybody sees omo's widget: its keys pass at once", async () => {
    const { omo, press } = await askedUnseen(12, { neverAnswered: true });
    press([DOWN, ENTER]);
    expect(omo.received).toBe("db=local");
  });

  for (const typed of [["g", "o"], ["\u001b[200~go\u001b[201~"], [BACKSPACE]])
    test(`Enter right after an answer sends the message once ${JSON.stringify(typed)} came in between`, async () => {
      const { harness, omo, run } = await ask([one]);
      await run(["!local", ENTER]);
      expect(omo.received).toBe("db=local");
      harness.setFocused(harness.editor);
      const got: string[] = [];
      for (const key of [ENTER, ...typed, ENTER]) harness.sendKey(key, () => got.push(key));
      expect(got).toEqual([...typed, ENTER]);
    });

  test("a doubled or held Enter does not send the half-typed message, and one meant later does", async () => {
    const { harness, omo, run } = await ask([one]);
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now);
    cleanups.push(async () => clock.mockRestore());
    await run(["!local", ENTER]);
    expect(omo.received).toBe("db=local");
    harness.setFocused(harness.editor);
    const sent: number[] = [];
    const enterAt = (ms: number): void => {
      clock.mockReturnValue(now + ms);
      harness.sendKey(ENTER, () => sent.push(ms));
    };
    for (const ms of [30, 500, 700, 900, 1_100, 1_300, 1_500]) enterAt(ms);
    expect(sent).toEqual([]);
    enterAt(1_800);
    expect(sent).toEqual([1_800]);
  });
});

describe("doriterm-dsp composer slash commands", () => {
  // None of these five contain "zzz"; omo's own fork of the project does not ship a command by that name either, so
  // it is a clean marker for "this one only comes from the session's own registered commands".
  const SESSION_COMMAND = { name: "zzz-deploy", description: "run the deploy pipeline" };

  test("typing /set narrows to omo's own built-in command, even with no session commands registered", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });

    const withSet = await openMenu(harness, "/set");
    expect(findOneByKind(withSet, "slashMenu")?.p["items"]).toEqual([
      { name: "settings", description: "Open settings menu" },
    ]);
  });

  test("a session's own registered command appears in the menu too, and a space ends the token", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [SESSION_COMMAND] });

    const withZzz = await openMenu(harness, "/zzz");
    expect(findOneByKind(withZzz, "slashMenu")?.p["items"]).toEqual([SESSION_COMMAND]);

    harness.sendKey(" ", () => harness.editor.insert(" "));
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "a space ends the command token");
  });

  test("Down and Enter move the highlight and pick without reaching the composer text", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });

    const withRe = await openMenu(harness, "/re");
    const names = (findOneByKind(withRe, "slashMenu")?.p["items"] as { name: string }[] | undefined)?.map(
      (item) => item.name,
    );
    expect(names).toEqual(["reload", "rename", "resume", "share", "tree"]);

    harness.sendKey("\u001b[B");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu")?.p["index"] === 1, "Down moves to the 2nd item");

    harness.sendKey("\r");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "Enter picks it and closes");
    expect(harness.setEditorTextCalls()).toEqual(["/rename "]);
    expect(harness.editor.getText()).toBe("/re");
  });

  test("Escape dismisses the menu for the current token, and it reopens once that token changes", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });

    await openMenu(harness, "/com");

    harness.sendKey("\u001b");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "Escape dismisses it");

    harness.sendKey("p", () => harness.editor.insert("p"));
    await harness.waitFor(
      (node) => findOneByKind(node, "slashMenu") !== undefined,
      "editing /com into /comp reopens it",
    );
  });

  test("clicking a suggestion sends the same pick event a keyboard Enter would, by its own index", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });

    const withRe = await openMenu(harness, "/re");
    const menuId = findOneByKind(withRe, "slashMenu")?.id;
    if (menuId === undefined) throw new Error("slashMenu node was not found");

    harness.sendEvent({ ev: "pick", id: menuId, index: 3 });
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "the click picks and closes it");
    expect(harness.setEditorTextCalls()).toEqual(["/share "]);
  });

  test("when /re has 9+ matches, all matches are sent and 8 ArrowDown presses highlight and pick the 9th (/rename)", async () => {
    const extraCommands = [
      { name: "reasoning", description: "Show or toggle reasoning" },
      { name: "recompile", description: "Recompile memory" },
      { name: "redraw", description: "Redraw screen" },
      { name: "reflect", description: "Run reflection" },
      { name: "reload-rules", description: "Reload rules" },
      { name: "remember", description: "Persist memory" },
      { name: "remote", description: "Remote devices" },
    ];
    const harness = await createHarness({ exposeFocusedEditor: true, commands: extraCommands });

    const withRe = await openMenu(harness, "/re");
    const names = (findOneByKind(withRe, "slashMenu")?.p["items"] as { name: string }[] | undefined)?.map(
      (item) => item.name,
    );
    expect(names).toEqual([
      "reasoning",
      "recompile",
      "redraw",
      "reflect",
      "reload",
      "reload-rules",
      "remember",
      "remote",
      "rename",
      "resume",
      "share",
      "tree",
    ]);

    for (let step = 0; step < 8; step += 1) harness.sendKey("\u001b[B");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu")?.p["index"] === 8, "8 ArrowDowns reach index 8");

    harness.sendKey("\r");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "Enter picks /rename and closes");
    expect(harness.setEditorTextCalls()).toEqual(["/rename "]);
  });

  test("picking /model from the slash menu with Enter opens the dock's model picker directly, in one Enter", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true, commands: [] });
    const withModel = await openMenu(harness, "/mod");
    expect(findOneByKind(withModel, "slashMenu")?.p["items"]).toContainEqual({
      name: "model",
      description: "Select model (opens selector UI)",
    });

    // pickSlashCommand itself redirects a picked name that SLASH_REDIRECTS knows (today: model, thinking) straight
    // to its dock popup, instead of just writing "/model " into the composer and waiting for a second Enter.
    harness.sendKey("\r");
    await harness.waitFor((node) => findOneByKind(node, "slashMenu") === undefined, "Enter picks /model and closes");
    await harness.waitFor((node) => findNode(node, "dock/bar/model")?.["open"] === true, "the picker opens");
    expect(harness.setEditorTextCalls()).toEqual([""]);
  });
});

describe("doriterm-dsp composer attachments", () => {
  test("an [Image #N] marker in the composer shows as a labeled card, and typing around it keeps both", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.sendKey("x", () => harness.editor.insert("[Image #1] x"));
    const withOne = await harness.waitFor(
      (node) => findOneByKind(node, "attachments") !== undefined,
      "the attachment row mounts for the one marker",
    );
    expect(findOneByKind(withOne, "attachments")?.p["items"]).toEqual([{ id: "1", label: "Image #1" }]);

    harness.sendKey("y", () => harness.editor.insert("[Image #2] y"));
    const withTwo = await harness.waitFor(
      (node) => (findOneByKind(node, "attachments")?.p["items"] as unknown[] | undefined)?.length === 2,
      "a second marker adds a second card",
    );
    expect(findOneByKind(withTwo, "attachments")?.p["items"]).toEqual([
      { id: "1", label: "Image #1" },
      { id: "2", label: "Image #2" },
    ]);
  });

  test("clicking a card's remove button drops only that marker from the composer text", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.sendKey("x", () => harness.editor.insert("[Image #1] [Image #2] caption"));
    const withBoth = await harness.waitFor(
      (node) => (findOneByKind(node, "attachments")?.p["items"] as unknown[] | undefined)?.length === 2,
      "both markers show as cards",
    );
    const rowId = findOneByKind(withBoth, "attachments")?.id;
    if (rowId === undefined) throw new Error("attachments row was not found");

    harness.sendEvent({ ev: "remove", id: rowId, item: ".*" });
    harness.sendEvent({ ev: "remove", id: rowId, item: "[bad" });
    harness.sendEvent({ ev: "remove", id: rowId, item: "1" });
    await harness.waitFor(
      (node) => (findOneByKind(node, "attachments")?.p["items"] as unknown[] | undefined)?.length === 1,
      "only the removed marker's card disappears",
    );
    expect(harness.setEditorTextCalls()).toEqual(["[Image #2] caption"]);
  });

  test("removing the last marker closes the attachment row", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    harness.sendKey("x", () => harness.editor.insert("[Image #1]"));
    const withOne = await harness.waitFor((node) => findOneByKind(node, "attachments") !== undefined, "the row mounts");
    const rowId = findOneByKind(withOne, "attachments")?.id;
    if (rowId === undefined) throw new Error("attachments row was not found");

    harness.sendEvent({ ev: "remove", id: rowId, item: "1" });
    await harness.waitFor((node) => findOneByKind(node, "attachments") === undefined, "the row closes");
  });
});
