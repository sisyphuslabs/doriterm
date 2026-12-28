import { afterAll, afterEach, describe, expect, jest, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { readExtensionSource } from "../../apps/host/src/skill/bundle-macro.ts";
import type { DspNode } from "../../apps/web/src/dsp/document.ts";
import { SUPPORTED_KINDS } from "../../apps/web/src/dsp/kinds.tsx";
import { DspSession } from "../../apps/web/src/dsp/session.ts";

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
  readonly rawInput: (data: string) => unknown;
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
  readonly thinkingLevels: () => readonly string[];
  readonly setFocused: (component: unknown) => void;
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
}): Promise<Harness> {
  const editor = new FakeTuiEditor();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const busHandlers = new Map<string, (event: unknown) => void>();
  const setEditorTextCalls: string[] = [];
  const thinkingLevels: string[] = [];
  let inputListener: ((data: string) => unknown) | null = null;
  let focused: unknown = editor;

  const session = new DspSession(
    {
      reply: (bytes) => inputListener?.(decoder.decode(bytes)),
      size: () => ({ cols: 80, cellWidth: 8, cellHeight: 17 }),
      dark: () => true,
      line: () => 0,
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
    setThinkingLevel: (level: string) => {
      thinkingLevels.push(level);
    },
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
      onTerminalInput: (handler: (data: string) => unknown) => {
        inputListener = handler;
        return () => {
          if (inputListener === handler) inputListener = null;
        };
      },
      setWidget: (_name: string, factory: (tui: unknown) => unknown) => {
        factory({
          terminal: { write: (data: string) => session.read(encoder.encode(data)) },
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
    rawInput: (data) => inputListener?.(data),
    sendEvent: (event) => session.event("omo", event),
    waitForEditor,
    fire: async (event, payload) => {
      await handlers.get(event)?.(payload, ctx);
    },
    fireBusEvent: (name, payload) => busHandlers.get(name)?.(payload),
    root,
    waitFor,
    setEditorTextCalls: () => [...setEditorTextCalls],
    thinkingLevels: () => [...thinkingLevels],
    setFocused: (component) => {
      focused = component;
    },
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

  test("the subagents badge counts only real subagent spawns, labels them from their own args, and clears on end", async () => {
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

    const withOne = await harness.waitFor(
      (node) => (findNode(node, "dock/subagents")?.["count"] as number | undefined) === 1,
      "only the real task spawn counts, not TaskCreate or task_output",
    );
    expect(findNode(withOne, "dock/subagents")?.["items"]).toEqual([
      { id: "c1", label: "fix the bug", status: "running" },
    ]);

    await harness.fire("tool_execution_end", { toolCallId: "c1", isError: false, result: { content: "done" } });
    await harness.waitFor((node) => findNode(node, "dock/subagents") === undefined, "badge gone once the spawn ends");

    await harness.fire("tool_execution_start", {
      toolCallId: "c4",
      toolName: "task",
      args: { description: "abandoned" },
    });
    await harness.waitFor(
      (node) => (findNode(node, "dock/subagents")?.["count"] as number | undefined) === 1,
      "a second spawn starts running",
    );

    // An aborted turn can skip tool_execution_end for a tool it never finished; agent_end must still clear it so
    // the badge does not report a subagent as running forever.
    await harness.fire("agent_end", {});
    await harness.waitFor(
      (node) => findNode(node, "dock/subagents") === undefined,
      "agent_end clears a spawn that never got its own tool_execution_end",
    );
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

    // The client sends this same toggle event when a pick, or an outside click, closes the picker (kinds-controls.tsx).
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

    expect(widget.keys).toEqual(["2"]);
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

const apcFrame = (verb: "r" | "e", payload: Record<string, unknown>): string =>
  `\u001b_dsp;${verb};${JSON.stringify(payload)}\u001b\\`;

const flushMicrotasks = (): Promise<void> =>
  Array.from({ length: 10 }).reduce<Promise<void>>((chain) => chain.then(() => undefined), Promise.resolve());

describe("doriterm-dsp APC input framing", () => {
  afterEach(() => jest.useRealTimers());

  test("dispatches two coalesced DSP APC frames in a single onInput chunk", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    const coalesced =
      apcFrame("e", { ev: "change", id: "dock/bar/think", value: "high" }) +
      apcFrame("e", { ev: "toggle", id: "dock/bar/model", open: true });
    expect(harness.rawInput(coalesced)).toEqual({ consume: true });

    expect(harness.thinkingLevels()).toEqual(["high"]);
    await harness.waitFor(
      (node) => findNode(node, "dock/bar/model")?.["open"] === true,
      "coalesced toggle opens picker",
    );
  });

  test("dispatches coalesced ack + toggle so the ack immediately releases the inflight frame", async () => {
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
          factory({ terminal: { write: (data: string) => writes.push(data) } });
        },
      },
    };

    const onStart = handlers.get("session_start");
    const onShutdown = handlers.get("session_shutdown");
    if (onStart === undefined || onShutdown === undefined) throw new Error("handlers not registered");
    await onStart({}, ctx);

    inputListener?.(apcFrame("r", { r: "hello", v: 1 }));
    await flushMicrotasks();
    // Flush the initial frame so inflight = true (awaiting ack).
    jest.advanceTimersByTime(30);
    const frameWrites = () => writes.filter((w) => w.startsWith("\u001b_dsp;f;"));
    expect(frameWrites()).toHaveLength(1);

    // Coalesce ack + toggle(model open) in one PTY read.
    const coalesced = apcFrame("e", { ev: "ack" }) + apcFrame("e", { ev: "toggle", id: "dock/bar/model", open: true });
    expect(inputListener?.(coalesced)).toEqual({ consume: true });

    // Because ack released inflight immediately, the toggle's frame flushes in 24ms (not 1500ms ACK_TIMEOUT_MS).
    jest.advanceTimersByTime(30);
    expect(frameWrites()).toHaveLength(2);
    expect(frameWrites()[1]).toContain('"open":true');

    // Release the second frame so shutdown finishes cleanly.
    inputListener?.(apcFrame("e", { ev: "ack" }));
    await onShutdown({}, ctx);
  });

  test("reassembles a DSP APC frame split across multiple onInput chunks without leaking bytes", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    // Open model picker so any leaked bytes would immediately corrupt picker.query via pickerKey().
    harness.sendEvent({ ev: "toggle", id: "dock/bar/model", open: true });
    await harness.waitFor((node) => findNode(node, "dock/bar/model")?.["open"] === true, "picker opens");

    const frame = apcFrame("e", { ev: "change", id: "dock/bar/think", value: "medium" });
    // Split inside the introducer, mid-JSON, and right between ESC and \ of ST.
    const chunks = [frame.slice(0, 4), frame.slice(4, 18), frame.slice(18, frame.length - 1), frame.slice(-1)];
    for (const chunk of chunks) {
      expect(harness.rawInput(chunk)).toEqual({ consume: true });
    }

    expect(harness.thinkingLevels()).toEqual(["medium"]);
    expect(findNode(harness.root() as DspNode, "dock/bar/model")?.["query"]).toBe("");
  });

  test("passes Alt+_ (ESC _) through immediately without holding for the next key, while reassembling splits from ESC _ d onward", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    // Alt+_ sends ESC _ (\u001b_) and must pass through untouched immediately.
    expect(harness.rawInput("\u001b_")).toBeUndefined();
    // A subsequent key must pass through independently, never buffered and combined into "\u001b_x".
    expect(harness.rawInput("x")).toBeUndefined();

    // Verify ESC _ followed by a frame + key leaves no buffered ESC _ attached to the key.
    expect(harness.rawInput("\u001b_")).toBeUndefined();
    expect(harness.rawInput(`${apcFrame("e", { ev: "change", id: "dock/bar/think", value: "low" })}x`)).toEqual({
      data: "x",
    });
    expect(harness.thinkingLevels()).toEqual(["low"]);

    // Trailing ESC _ after ordinary text also passes through immediately.
    expect(harness.rawInput("hi\u001b_")).toBeUndefined();
    expect(harness.rawInput("y")).toBeUndefined();

    // Frames split from ESC _ d (3 chars) onward still reassemble cleanly.
    const toggleFrame = apcFrame("e", { ev: "toggle", id: "dock/bar/model", open: true });
    expect(toggleFrame.startsWith("\u001b_d")).toBe(true);
    expect(harness.rawInput(toggleFrame.slice(0, 3))).toEqual({ consume: true });
    expect(harness.rawInput(toggleFrame.slice(3))).toEqual({ consume: true });
    await harness.waitFor(
      (node) => findNode(node, "dock/bar/model")?.["open"] === true,
      "frame split at ESC _ d reassembles and opens picker",
    );

    harness.sendKey("\u001b");
    await harness.waitFor((node) => findNode(node, "dock/bar/model")?.["open"] === false, "Escape closes picker");

    // Splits at ESC _ dsp (5 chars) with surrounding text also reassemble cleanly.
    const thinkFrame = apcFrame("e", { ev: "change", id: "dock/bar/think", value: "high" });
    expect(harness.rawInput(`a${thinkFrame.slice(0, 5)}`)).toEqual({ data: "a" });
    expect(harness.rawInput(`${thinkFrame.slice(5)}b`)).toEqual({ data: "b" });
    expect(harness.thinkingLevels()).toEqual(["low", "high"]);
  });

  test("separates mixed keystrokes and DSP APC frames in arrival order", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    // Normal keystrokes before and after an APC frame pass through as { data } while APC executes.
    const mixed = `ab${apcFrame("e", { ev: "change", id: "dock/bar/think", value: "low" })}cd`;
    expect(harness.rawInput(mixed)).toEqual({ data: "abcd" });
    expect(harness.thinkingLevels()).toEqual(["low"]);

    // Text before a toggle-open APC is forwarded, while keys after it go straight to pickerKey.
    const openMidChunk = `x${apcFrame("e", { ev: "toggle", id: "dock/bar/model", open: true })}claude`;
    expect(harness.rawInput(openMidChunk)).toEqual({ data: "x" });
    const withQuery = await harness.waitFor(
      (node) => findNode(node, "dock/bar/model")?.["query"] === "claude",
      "keys after toggle-open APC routed to picker",
    );
    expect(findNode(withQuery, "dock/bar/model")?.["open"]).toBe(true);

    // Close picker via lone Escape (must not be buffered as a partial APC introducer).
    harness.sendKey("\u001b");
    await harness.waitFor((node) => findNode(node, "dock/bar/model")?.["open"] === false, "Escape closes picker");

    // Text followed by a split APC frame does not leak raw APC bytes, and trailing text arrives on completion.
    const splitFrame = apcFrame("e", { ev: "change", id: "dock/bar/think", value: "high" });
    expect(harness.rawInput(`hi${splitFrame.slice(0, 15)}`)).toEqual({ data: "hi" });
    expect(harness.rawInput(`${splitFrame.slice(15)}!`)).toEqual({ data: "!" });
    expect(harness.thinkingLevels()).toEqual(["low", "high"]);
  });

  test("drops an oversized or truncated malformed APC without leaking bytes and recovers on the next frame", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });

    // Oversized APC with no ST followed by a fresh introducer resyncs on the new frame.
    expect(harness.rawInput(`\u001b_dsp;${"x".repeat(300_000)}`)).toEqual({ consume: true });
    expect(harness.rawInput(apcFrame("e", { ev: "change", id: "dock/bar/think", value: "low" }))).toEqual({
      consume: true,
    });
    expect(harness.thinkingLevels()).toEqual(["low"]);

    // Multi-chunk oversized APC: tail chunks before ST must not leak into the editor or pickerKey,
    // and bytes immediately after ST (including ST split across ESC and \) must resume normally.
    expect(harness.rawInput(`\u001b_dsp;${"a".repeat(200_000)}`)).toEqual({ consume: true });
    expect(harness.rawInput("b".repeat(100_000))).toEqual({ consume: true });
    expect(harness.rawInput("middle_tail_must_drop")).toEqual({ consume: true });
    expect(harness.rawInput("leaked_tail\u001b\\ok")).toEqual({ data: "ok" });

    // Oversized APC whose ST is split across chunks (\u001b then \) also drops cleanly and forwards text after ST.
    expect(harness.rawInput(`\u001b_dsp;${"c".repeat(300_000)}`)).toEqual({ consume: true });
    expect(harness.rawInput("still_dropping\u001b")).toEqual({ consume: true });
    expect(harness.rawInput("\\after")).toEqual({ data: "after" });

    // Oversized APC interrupted by a split fresh introducer (\u001b_ds then p;...) recovers and parses the new frame.
    expect(harness.rawInput(`\u001b_dsp;${"d".repeat(300_000)}\u001b_ds`)).toEqual({ consume: true });
    expect(
      harness.rawInput(`p;e;${JSON.stringify({ ev: "change", id: "dock/bar/think", value: "medium" })}\u001b\\`),
    ).toEqual({
      consume: true,
    });
    expect(harness.thinkingLevels()).toEqual(["low", "medium"]);

    // Unterminated malformed APC immediately followed by a valid frame resyncs cleanly.
    const resync = `\u001b_dsp;corrupt${apcFrame("e", { ev: "change", id: "dock/bar/think", value: "high" })}`;
    expect(harness.rawInput(resync)).toEqual({ consume: true });
    expect(harness.thinkingLevels()).toEqual(["low", "medium", "high"]);
  });
});

describe("doriterm-dsp open() re-entrancy and shutdown lifecycle", () => {
  afterEach(() => jest.useRealTimers());

  test("concurrent hello replies run open() once with no duplicate transcript/cost and only one beacon interval", async () => {
    jest.useFakeTimers();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
    const writes: string[] = [];
    let inputListener: ((data: string) => unknown) | null = null;
    const entriesDeferred = Promise.withResolvers<unknown[]>();

    const session = new DspSession(
      {
        reply: (bytes) => {
          // Do not auto-reply to hello here so the test explicitly sends concurrent hello replies.
          const decoded = decoder.decode(bytes);
          if (!decoded.includes('"r":"hello"')) inputListener?.(decoded);
        },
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
      sessionManager: { getEntries: () => entriesDeferred.promise },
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

    const onStart = handlers.get("session_start");
    const onShutdown = handlers.get("session_shutdown");
    if (onStart === undefined || onShutdown === undefined) throw new Error("handlers not registered");
    await onStart({}, ctx);

    const helloReply = apcFrame("r", { r: "hello", v: 1 });
    // Send two concurrent hello replies while uiContextEntries() is still pending.
    inputListener?.(helloReply);
    inputListener?.(helloReply);

    entriesDeferred.resolve([
      { type: "message", message: { role: "user", content: "hi there" } },
      {
        type: "message",
        message: {
          role: "assistant",
          content: "hello back",
          usage: { input: 100, cacheRead: 0, cacheWrite: 0, cost: { total: 0.25 } },
        },
      },
    ]);
    await flushMicrotasks();

    jest.advanceTimersByTime(30);
    const root = session.getSnapshot().surface?.root;
    expect(root).toBeDefined();
    if (root === undefined) throw new Error("expected open surface");

    const prompts = findAllNodes(root, (node) => node.p["chatPart"] === "prompt");
    const replies = findAllNodes(root, (node) => node.p["chatPart"] === "reply");
    expect(prompts).toHaveLength(1);
    expect(replies).toHaveLength(1);
    expect(findNode(root, "dock/bar/cost")?.["text"]).toBe("$0.250");

    const adoptWrites = () => writes.filter((w) => w.includes('"adopt":true')).length;
    expect(adoptWrites()).toBe(0);
    jest.advanceTimersByTime(1500);
    expect(adoptWrites()).toBe(1);
    jest.advanceTimersByTime(1500);
    expect(adoptWrites()).toBe(2);

    await onShutdown({}, ctx);
    jest.advanceTimersByTime(10_000);
    expect(adoptWrites()).toBe(2);
  });

  test("session_shutdown arriving during pending uiContextEntries() prevents post-shutdown publish and leaks zero intervals", async () => {
    jest.useFakeTimers();
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
    const writes: string[] = [];
    let inputListener: ((data: string) => unknown) | null = null;
    const entriesDeferred = Promise.withResolvers<unknown[]>();

    const activeIntervals = new Set<ReturnType<typeof setInterval>>();
    const realSetInterval = globalThis.setInterval;
    const realClearInterval = globalThis.clearInterval;
    globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
      const id = realSetInterval(...args);
      activeIntervals.add(id);
      return id;
    }) as typeof setInterval;
    globalThis.clearInterval = ((id?: ReturnType<typeof setInterval>) => {
      if (id !== undefined) activeIntervals.delete(id);
      realClearInterval(id);
    }) as typeof clearInterval;

    try {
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
        sessionManager: { getEntries: () => entriesDeferred.promise },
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
      const onShutdown = handlers.get("session_shutdown");
      if (onStart === undefined || onShutdown === undefined) throw new Error("handlers not registered");
      await onStart({}, ctx);

      // Trigger open(); it now awaits entriesDeferred.promise.
      inputListener?.(apcFrame("r", { r: "hello", v: 1 }));
      const writesBeforeShutdown = writes.length;

      // Shut down before uiContextEntries() resolves.
      await onShutdown({}, ctx);

      // Now resolve uiContextEntries() and let any pending microtasks/timers settle.
      entriesDeferred.resolve([{ type: "message", message: { role: "user", content: "late entry" } }]);
      await flushMicrotasks();
      jest.advanceTimersByTime(10_000);

      expect(writes.slice(writesBeforeShutdown)).toEqual([]);
      expect(activeIntervals.size).toBe(0);

      // A late hello reply after shutdown must also be ignored.
      inputListener?.(apcFrame("r", { r: "hello", v: 1 }));
      await flushMicrotasks();
      jest.advanceTimersByTime(10_000);
      expect(writes.slice(writesBeforeShutdown)).toEqual([]);
      expect(activeIntervals.size).toBe(0);
    } finally {
      globalThis.setInterval = realSetInterval;
      globalThis.clearInterval = realClearInterval;
    }
  });
});
