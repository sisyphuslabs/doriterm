import type { ExtensionAPI, ExtensionContext } from "@code-yeongyu/senpi";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  ActivityLedger,
  outcomeLine,
  parseMonitorState,
  parseOutcomes,
  parseWakeSource,
  type Outcome,
  type OutcomeTone,
} from "./activity.ts";
import { askUserQuestionNode, askUserRequestId } from "./ask-user.ts";
import {
  focusedComponent,
  resolveEditorCursor,
  type EditorUiSurface,
  type FocusedTuiSurface,
} from "./editor-cursor.ts";
import { questionKeys } from "./question-keys.ts";
import { viewSight } from "./question-sight.ts";
import { createAuthSlash } from "./slash-auth.ts";
import { createCoreSlash } from "./slash-core.ts";
import { createSessionSlash } from "./slash-session.ts";
import { fmtTokens, type NoticeTone, type SlashHost, type SlashModule } from "./slash.ts";

const ESC = "\u001b";
const ST = `${ESC}\\`;
const APC = `${ESC}_dsp`;
const INTRODUCER = `${APC};`;
const SURFACE = "omo";
// A plain CR/LF in legacy mode, or a kitty-protocol CSI (ESC [ 13 u, with an optional modifier field) in extended mode.
const ENTER_KEY = /^(?:\r|\n|\u001b\[13(?:;\d+)?u)$/;
const isEnterKey = (data: string): boolean => ENTER_KEY.test(data);
const SWALLOWS_APC = ["TMUX", "STY", "ZELLIJ"] as const;
const CHUNK_CHARS = 48_000;
const FRAME_DELAY_MS = 24;
const BEACON_MS = 1500;
const MAX_KEPT_BLOB_CHARS = 8 * 1024 * 1024;
const ACK_TIMEOUT_MS = 1500;
const HELLO_RETRY_MS = 2000;
const QUESTION_NOTE = "dock/question";
const ANSWERS = "answers";

type Op = unknown[];
export interface Node {
  readonly id: string;
  readonly k: string;
  readonly p?: Record<string, unknown>;
  readonly c?: readonly Node[];
}
interface Held {
  readonly id: string;
  readonly k: string;
  readonly p: Record<string, unknown>;
  c: Held[];
}

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (block): block is { type: "text"; text: string } => block?.type === "text" && typeof block.text === "string",
    )
    .map((block) => block.text)
    .join("\n");
};

const imagesOf = (content: unknown): { mime: string; data: string }[] =>
  Array.isArray(content)
    ? content
        .filter(
          (block): block is { type: "image"; data: string; mimeType: string } =>
            block?.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string",
        )
        .map((block) => ({ mime: block.mimeType, data: block.data }))
    : [];

const thinkingOf = (content: unknown): string => {
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (block): block is { type: "thinking"; thinking: string } =>
        block?.type === "thinking" && typeof block.thinking === "string",
    )
    .map((block) => block.thinking)
    .join("\n\n");
};

/** What a tool call works on. A path goes whole, with its last name as `targetShort` for a row too narrow for it. */
const targetOf = (args: unknown): { target: string; targetShort?: string } => {
  if (typeof args !== "object" || args === null) return { target: "" };
  const named = args as Record<string, unknown>;
  const path = named["path"] ?? named["file_path"];
  if (named["command"] === undefined && typeof path === "string") {
    const name = path.split(/[/\\]/).findLast((part) => part !== "");
    return name === undefined || name === path ? { target: path } : { target: path, targetShort: name };
  }
  const first = named["command"] ?? named["pattern"] ?? named["query"] ?? named["url"];
  return { target: typeof first === "string" ? (first.split("\n")[0] ?? "").slice(0, 120) : "" };
};

const compactArgs = (args: unknown): string => {
  if (typeof args === "object" && args !== null && "command" in args && typeof args.command === "string") {
    return args.command;
  }
  return JSON.stringify(args ?? {}, null, 2);
};

const keep = (node: Node): Held => ({ id: node.id, k: node.k, p: { ...node.p }, c: (node.c ?? []).map(keep) });

const MODEL_ID = "dock/bar/model";
const THINK_ID = "dock/bar/think";
const ATTACHMENTS_ID = "dock/attachments";
const ACTIVITY_ID = "dock/activity";
/** The glyph and tone each kind of outcome line is drawn with; only an outcome that said so is drawn as a success. */
const OUTCOME_LOOK: Readonly<Record<OutcomeTone, { icon: string; tone: string }>> = {
  ok: { icon: "check", tone: "success" },
  failed: { icon: "x-circle", tone: "error" },
  neutral: { icon: "info", tone: "dim" },
};
const SLASH_MENU_ID = "dock/slashmenu";
const ACTION_COMMAND = "doriterm-dsp";
/**
 * omo's own built-in slash commands - `pi.getCommands()` covers only extension-registered commands, prompt
 * templates and skills, not these, and there is no extension-facing accessor for them either. Hand-copied from
 * the shipped build's own list (issue DSP backlog 2026-12-22); keep in sync by hand if omo adds or renames one.
 */
const BUILTIN_SLASH_COMMANDS: readonly { name: string; description: string }[] = [
  { name: "settings", description: "Open settings menu" },
  { name: "model", description: "Select model (opens selector UI)" },
  { name: "tree", description: "Navigate session tree (switch branches)" },
  { name: "thinking", description: "Set thinking level" },
  { name: "scoped-models", description: "Enable/disable models for Ctrl+P cycling" },
  { name: "favorite-models", description: "Manage favorite models for Ctrl+P cycling" },
  { name: "export", description: "Export session (HTML default, or specify path: .html/.jsonl)" },
  { name: "import", description: "Import and resume a session from a JSONL file" },
  { name: "share", description: "Share session as a secret GitHub gist" },
  { name: "copy", description: "Copy last agent message to clipboard" },
  { name: "rename", description: "Rename the current session" },
  { name: "name", description: "Alias of /rename (set session display name)" },
  { name: "session", description: "Show session info and stats" },
  { name: "changelog", description: "Show changelog entries" },
  { name: "hotkeys", description: "Show all keyboard shortcuts" },
  { name: "fork", description: "Create a new fork from a previous user message" },
  { name: "clone", description: "Duplicate the current session at the current position" },
  { name: "trust", description: "Save project trust decision for future sessions" },
  { name: "login", description: "Configure provider authentication" },
  { name: "logout", description: "Remove provider authentication" },
  { name: "new", description: "Start a new session" },
  { name: "compact", description: "Manually compact the session context" },
  { name: "resume", description: "Resume a different session" },
  { name: "sessions", description: "Alias of /resume (browse and resume past sessions)" },
  { name: "reload", description: "Reload keybindings, extensions, skills, prompts, themes, and context files" },
  { name: "quit", description: "Quit omo" },
  { name: "exit", description: "Quit omo (alias of /quit)" },
];

type ThinkingLevel = Parameters<ExtensionAPI["setThinkingLevel"]>[0];

/** Every space-separated word of a query is somewhere in the model's name, id or provider, whatever its case. */
const matchesQuery = (option: { label: string; detail: string; group: string }, query: string): boolean => {
  const haystack = `${option.label} ${option.detail} ${PROVIDER_NAME[option.group] ?? option.group}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "")
    .every((word) => haystack.includes(word));
};

/** The bundled mark (a `provider-icons` file stem) each provider omo supports is drawn with. */
const PROVIDER_MARK: Readonly<Record<string, string>> = {
  anthropic: "anthropic",
  "anthropic-subscription": "claude-color",
  openai: "openai",
  "chatgpt-subscription": "openai",
  "azure-openai-responses": "azure-color",
  google: "gemini-color",
  "google-vertex": "vertexai-color",
  "vertex-garden": "vertexai-color",
  "amazon-bedrock": "bedrock-color",
  mistral: "mistral-color",
  groq: "groq",
  cerebras: "cerebras-color",
  venice: "venice-color",
  "cloudflare-ai-gateway": "cloudflare-color",
  "cloudflare-workers-ai": "cloudflare-color",
  xai: "xai",
  meta: "meta-color",
  openrouter: "openrouter-color",
  "vercel-ai-gateway": "vercel",
  huggingface: "huggingface-color",
  fireworks: "fireworks-color",
  together: "together-color",
  baseten: "baseten",
  "kimi-coding": "kimi-color",
  moonshotai: "moonshot",
  minimax: "minimax-color",
  "minimax-cn": "minimax-color",
  "qwen-token-plan": "qwen-color",
  "qwen-token-plan-individual": "qwen-color",
  "qwen-token-plan-cn": "qwen-color",
  "alibaba-token-plan": "alibaba-color",
  xiaomi: "xiaomimimo",
  "xiaomi-token-plan-cn": "xiaomimimo",
  "xiaomi-token-plan-ams": "xiaomimimo",
  "xiaomi-token-plan-sgp": "xiaomimimo",
  zai: "zai",
  "zai-coding-cn": "zai",
  deepseek: "deepseek-color",
  nvidia: "nvidia-color",
  ollama: "ollama",
  "github-copilot": "githubcopilot",
  cursor: "cursor",
  opencode: "opencode",
  "opencode-go": "opencode",
  "ant-ling": "ling-color",
};

const PROVIDER_NAME: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  "anthropic-subscription": "Claude",
  openai: "OpenAI",
  "chatgpt-subscription": "ChatGPT",
  "azure-openai-responses": "Azure OpenAI",
  google: "Google",
  "vertex-garden": "Vertex AI",
  "amazon-bedrock": "Amazon Bedrock",
  xai: "xAI",
  openrouter: "OpenRouter",
  opencode: "OpenCode Zen",
  "opencode-go": "OpenCode Go",
  opengateway: "OpenGateway",
  "github-copilot": "GitHub Copilot",
  deepseek: "DeepSeek",
  nvidia: "NVIDIA",
  huggingface: "Hugging Face",
  together: "Together AI",
  "kimi-coding": "Kimi",
};

/** A provider with no official mark in the bundled set gets a neutral glyph rather than an invented logo. */
const providerIcon = (provider: string): string =>
  PROVIDER_MARK[provider] === undefined ? "cpu" : `provider:${PROVIDER_MARK[provider]}`;

/** A model's own name without the vendor word its provider mark already says, as in `Haiku 5.5`. */
const shortModelName = (name: string): string => name.replace(/^Claude /, "").replace(/ \(latest\)$/, "");
const GOAL_TEXT_CHARS = 120;

const finite = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);

const fmtMoney = (dollars: number): string => `$${dollars.toFixed(dollars < 1 ? 3 : 2)}`;

const stat = (id: string, icon: string, text: string, truncate = false): Node => ({
  id,
  k: "row",
  p: {},
  c: [
    { id: `${id}/i`, k: "icon", p: { name: icon, tone: "dim" }, c: [] },
    { id: `${id}/t`, k: "text", p: { text, tone: "dim", ...(truncate ? { truncate: true } : {}) }, c: [] },
  ],
});

const goalBadge = (text: string): Node => ({ id: "dock/goal", k: "goal", p: { text } });

/**
 * Mirrors the omo session to a terminal that speaks the Doriterm Surface Protocol (DSP: its messages are APC strings,
 * `ESC _ dsp;`). The hello is answered by the terminal after its own DA1 answer when a multiplexer core answers
 * queries itself, so this side accepts the reply whenever it comes. The terminal's cells keep being drawn as usual;
 * a DSP terminal covers them with the native surface.
 * The whole surface is kept here and announced again every moment with `adopt`: a terminal that
 * does not hold it (a reload, another window) answers `gone`, and the whole surface is sent again, so the terminal
 * keeps no state of its own across attaches and only ever speaks to a program that has just spoken.
 */
export default function (pi: ExtensionAPI) {
  let uiContext: {
    ui: EditorUiSurface & {
      setEditorText?: (text: string) => void;
      notify?: (message: string, type?: "info") => void;
      onTerminalInput: (handler: (data: string) => unknown) => unknown;
    };
  } | null = null;
  let active = false;
  let opened = false;
  let seq = 0;
  let counter = 0;
  let chunkCounter = 0;
  let inflight = false;
  let closing = false;
  let idle: (() => void) | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let ackTimer: ReturnType<typeof setTimeout> | null = null;
  let editorSyncTimer: ReturnType<typeof setTimeout> | null = null;
  let helloRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let beacon: ReturnType<typeof setInterval> | null = null;
  let lastEditor = "";
  let lastCursor = 0;
  const pendingCursorKeys: string[] = [];
  let currentAssistant: string | null = null;
  let currentTurn: string | null = null;
  const structural: Op[] = [];
  const propUpdates = new Map<string, Record<string, unknown>>();
  const textUpdates = new Map<string, { mode: "append" | "replace"; text: string }>();
  const toolIds = new Map<string, string>();
  const thoughts = new Set<string>();
  const surface: Held = { id: SURFACE, k: "col", p: {}, c: [] };
  const blobs = new Map<string, { mime: string; data: string }>();
  let sessionCtx: ExtensionContext | null = null;
  const spent = { cost: 0, input: 0, cacheRead: 0, cacheWrite: 0 };
  let branch = "";
  let tps: number | null = null;
  let streamStart = 0;
  let ticks = 0;
  const sight = viewSight();
  /**
   * What no view has drawn yet, with the frame that carries it (Infinity until it is sent): a question's card by its id,
   * and the answers given last by ANSWERS.
   */
  const undrawn = new Map<string, number>();
  const picker = { open: false, query: "", cursor: 0, active: "" };
  const slashMenu: {
    open: boolean;
    items: readonly { name: string; description: string }[];
    index: number;
    dismissedFor: string | null;
  } = {
    open: false,
    items: [],
    index: 0,
    dismissedFor: null,
  };
  /**
   * Whether a tool call is a subagent spawn, read from the tool call's own name, matched exactly (not as a substring,
   * so an unrelated todo/task-list tool such as TaskCreate, TaskUpdate, TaskList or TaskGet does not count as one).
   * Only a foreground spawn is told by its tool call: a background one (`run_in_background`) ends in an instant while
   * its child runs on, and omo's own bus snapshots (`wake_source_state`) tell of that child.
   */
  const SUBAGENT_TOOL_NAMES = new Set(["task", "subagent", "spawn_subagent"]);
  const looksLikeSubagentTool = (name: string): boolean => SUBAGENT_TOOL_NAMES.has(name.toLowerCase());
  const runsInBackground = (args: unknown): boolean =>
    typeof args === "object" && args !== null && (args as Record<string, unknown>)["run_in_background"] === true;
  /** A subagent spawn's own target fields, read before falling back to the raw tool name as its dock label. */
  const subagentLabel = (args: unknown, toolName: string): string => {
    if (typeof args !== "object" || args === null) return toolName;
    const named = args as Record<string, unknown>;
    const fields = ["description", "task_summary", "subagent_type", "agent", "prompt"] as const;
    const first = fields.map((field) => named[field]).find((value) => typeof value === "string" && value !== "");
    return typeof first === "string" ? (first.split("\n")[0] ?? "").slice(0, 120) : toolName;
  };
  const refreshActivity = (): void => {
    if (!opened) return;
    const view = activity.view();
    present(
      ACTIVITY_ID,
      view.count > 0 || view.items.length > 0,
      "dock/bar/badges",
      () => ({ id: ACTIVITY_ID, k: "activity", p: {} }),
      null,
    );
    put(ACTIVITY_ID, { ...view });
  };
  const activity = new ActivityLedger(refreshActivity);
  // Subscribed here, not at session_start: omo publishes its first (empty) snapshots before the session starts, and
  // each snapshot replaces its source's last, so the current state must be kept whether or not the dock is open.
  pi.events.on("wake_source_state", (event: unknown) => {
    const parsed = parseWakeSource(event);
    if (parsed !== null) activity.replace(parsed.kind, parsed.snapshot);
  });
  pi.events.on("terminal_monitor_state", (event: unknown) => {
    const snapshot = parseMonitorState(event);
    if (snapshot !== null) activity.replace("monitor", snapshot);
  });
  const pendingQuestions = new Map<string, string>();
  const isQuestionNode = (id: string): boolean => [...pendingQuestions.values()].includes(id);

  let hostTui: FocusedTuiSurface | null = null;
  let terminal: { write(data: string): void } | null = null;
  const emit = (data: string): void => terminal?.write(data);

  const nextId = (prefix: string): string => `${prefix}${(counter++).toString(36)}`;

  const find = (id: string, from: Held = surface): Held | undefined => {
    if (from.id === id) return from;
    for (const child of from.c) {
      const hit = find(id, child);
      if (hit !== undefined) return hit;
    }
    return undefined;
  };

  const parentOf = (id: string, from: Held = surface): Held | undefined => {
    for (const child of from.c) {
      if (child.id === id) return from;
      const hit = parentOf(id, child);
      if (hit !== undefined) return hit;
    }
    return undefined;
  };

  const write = (verb: "q" | "o" | "f" | "x", body: unknown): void => {
    const json = JSON.stringify(body);
    if (json.length <= CHUNK_CHARS) {
      emit(`${APC};${verb};${json}${ST}`);
      return;
    }
    const chunk = `c${(chunkCounter++).toString(36)}`;
    for (let at = 0; at < json.length;) {
      let end = Math.min(at + CHUNK_CHARS, json.length);
      if (end < json.length) {
        const comma = json.lastIndexOf(",", end);
        if (comma > at) end = comma + 1;
        else if (json.charCodeAt(end - 1) >= 0xd800 && json.charCodeAt(end - 1) <= 0xdbff) end -= 1;
      }
      const more = end < json.length ? "m=1;" : "";
      emit(`${APC};${verb};c=${chunk};${more}${json.slice(at, end)}${ST}`);
      at = end;
    }
  };

  const writeBlob = (id: string): void => {
    const blob = blobs.get(id);
    if (blob === undefined) return;
    if (blob.data.length <= CHUNK_CHARS) {
      emit(`${APC};b;mime=${blob.mime};${blob.data}${ST}`);
      return;
    }
    const group = `c${(chunkCounter++).toString(36)}`;
    for (let at = 0; at < blob.data.length; at += CHUNK_CHARS) {
      const end = Math.min(at + CHUNK_CHARS, blob.data.length);
      const more = end < blob.data.length ? "m=1;" : "";
      const mime = at === 0 ? `mime=${blob.mime};` : "";
      emit(`${APC};b;c=${group};${more}${mime}${blob.data.slice(at, end)}${ST}`);
    }
  };

  const keepBlob = (image: { mime: string; data: string }): string => {
    const id = createHash("sha256").update(Buffer.from(image.data, "base64")).digest("hex");
    blobs.delete(id);
    blobs.set(id, image);
    let total = [...blobs.values()].reduce((sum, blob) => sum + blob.data.length, 0);
    for (const oldest of blobs.keys()) {
      if (total <= MAX_KEPT_BLOB_CHARS || oldest === id) break;
      total -= blobs.get(oldest)?.data.length ?? 0;
      blobs.delete(oldest);
    }
    if (opened) writeBlob(id);
    return id;
  };

  const imageNode = (parent: string, image: { mime: string; data: string }): Node => ({
    id: `${parent}/${nextId("i")}`,
    k: "image",
    p: { blob: keepBlob(image), alt: "image" },
  });

  const schedule = (): void => {
    if (flushTimer === null) flushTimer = setTimeout(flush, FRAME_DELAY_MS);
  };

  function flush(): void {
    flushTimer = null;
    if (!opened || inflight || closing) return;
    const ops: Op[] = structural.splice(0);
    for (const [id, props] of propUpdates) ops.push(["set", id, props]);
    propUpdates.clear();
    for (const [id, { mode, text }] of textUpdates) ops.push(["text", id, mode, text]);
    textUpdates.clear();
    if (ops.length === 0) return;
    inflight = true;
    seq += 1;
    sight.sent();
    for (const [what, frame] of undrawn) if (frame === Infinity) undrawn.set(what, seq);
    write("f", { sf: SURFACE, s: seq, ops });
    ackTimer = setTimeout(() => {
      releaseFrame();
      schedule();
    }, ACK_TIMEOUT_MS);
  }

  /** Stops waiting for the frame in flight, and wakes a shutdown that waits for its answer. */
  const releaseFrame = (): void => {
    if (ackTimer !== null) clearTimeout(ackTimer);
    ackTimer = null;
    inflight = false;
    idle?.();
    idle = null;
  };

  /**
   * Any answer is a sign of life. An answer covers its frame and every one before it, and they come in order: only one
   * that reaches the newest frame ends the wait for it, while an older one arrived past its own wait.
   */
  const acked = (s: unknown): void => {
    sight.answered();
    if (typeof s !== "number" || s < seq) return;
    releaseFrame();
    schedule();
  };

  const add = (parent: string, node: Node, before: string | null = null): void => {
    const holder = find(parent);
    if (holder === undefined) return;
    const at = before === null ? -1 : holder.c.findIndex((child) => child.id === before);
    holder.c.splice(at < 0 ? holder.c.length : at, 0, keep(node));
    structural.push(["add", node.id, parent, before, node]);
    schedule();
  };

  const remove = (id: string): void => {
    const holder = parentOf(id);
    if (holder === undefined) return;
    holder.c = holder.c.filter((child) => child.id !== id);
    structural.push(["del", id]);
    schedule();
  };

  const setProps = (id: string, props: Record<string, unknown>): void => {
    const node = find(id);
    if (node !== undefined) Object.assign(node.p, props);
    propUpdates.set(id, { ...propUpdates.get(id), ...props });
    schedule();
  };

  const setText = (id: string, text: string): void => {
    const node = find(id);
    if (node === undefined) return;
    const held = typeof node.p["text"] === "string" ? node.p["text"] : "";
    if (text === held) return;
    node.p["text"] = text;
    const unsent = textUpdates.get(id);
    textUpdates.set(
      id,
      text.startsWith(held)
        ? { mode: unsent?.mode ?? "append", text: (unsent?.text ?? "") + text.slice(held.length) }
        : { mode: "replace", text },
    );
    schedule();
  };

  const addUser = (text: string, images: { mime: string; data: string }[] = []): void => {
    if (currentTurn !== null) setProps(currentTurn, { collapsed: true });
    const turnId = `main/${nextId("turn")}`;
    add("main", { id: turnId, k: "turn", p: { collapsed: false }, c: [] });
    currentTurn = turnId;
    const id = `${turnId}/u`;
    add(turnId, {
      id,
      k: "col",
      p: { chatPart: "prompt" },
      c: [{ id: `${id}/t`, k: "text", p: { text } }, ...images.map((image) => imageNode(id, image))],
    });
  };

  const addAssistant = (text: string): string => {
    const parent = currentTurn ?? "main";
    const id = `${parent}/${nextId("a")}`;
    add(parent, { id, k: "col", p: { chatPart: "reply" }, c: [{ id: `${id}/t`, k: "md", p: { text } }] });
    return id;
  };

  const showAssistant = (id: string, content: unknown, live: boolean): void => {
    const thinking = thinkingOf(content);
    if (thinking !== "") {
      if (!thoughts.has(id)) {
        thoughts.add(id);
        add(
          id,
          {
            id: `${id}/th`,
            k: "col",
            p: { chatPart: "thought", live: true, collapsed: false },
            c: [{ id: `${id}/th/t`, k: "md", p: { text: "" } }],
          },
          `${id}/t`,
        );
      }
      setText(`${id}/th/t`, thinking);
      setProps(`${id}/th`, live ? { live } : { live, collapsed: true });
    }
    setText(`${id}/t`, textOf(content));
  };

  const addTool = (callId: string, name: string, args: unknown): void => {
    const parent = currentTurn ?? "main";
    const id = `${parent}/${nextId("t")}`;
    toolIds.set(callId, id);
    add(parent, {
      id,
      k: "tool",
      p: { name, title: name, status: "running", ...targetOf(args) },
      c: [
        { id: `${id}/in`, k: "code", p: { label: "Input", text: compactArgs(args) } },
        { id: `${id}/out`, k: "ansi", p: { label: "Output", text: "" } },
      ],
    });
  };

  /** One compact transcript line for a finished piece of work, kept in the turn the way a tool call is. */
  const addOutcome = (outcome: Outcome): void => {
    const { label, durationMs } = activity.settle(outcome);
    const look = OUTCOME_LOOK[outcome.tone];
    const parent = currentTurn ?? "main";
    const id = `${parent}/${nextId("n")}`;
    add(parent, {
      id,
      k: "row",
      p: {},
      c: [
        { id: `${id}/i`, k: "icon", p: { name: look.icon, tone: look.tone }, c: [] },
        {
          id: `${id}/t`,
          k: "text",
          p: { text: outcomeLine(outcome, label, durationMs), tone: look.tone, truncate: true },
          c: [],
        },
      ],
    });
  };

  /**
   * The command token being typed, while the composer holds nothing but a `/` and a run of non-space characters -
   * the same phase the ANSI TUI's own slash-command autocomplete covers; once a space starts the arguments this
   * returns null and the menu closes, matching that phase boundary.
   */
  const slashToken = (text: string): string | null => {
    const match = /^\/(\S*)$/.exec(text);
    return match === null ? null : (match[1] ?? "");
  };

  /**
   * Candidates for a typed `/` token, combining `BUILTIN_SLASH_COMMANDS` with the session's own registered
   * commands, prompt templates and skills from `pi.getCommands()`.
   */
  const slashSuggestions = (query: string): { name: string; description: string }[] => {
    const needle = query.toLowerCase();
    const seen = new Set<string>();
    const candidates = [
      ...BUILTIN_SLASH_COMMANDS,
      ...pi
        .getCommands()
        .filter((command) => command.name !== ACTION_COMMAND)
        .map((command) => ({ name: command.name, description: command.description ?? "" })),
    ].filter((command) => (seen.has(command.name) ? false : (seen.add(command.name), true)));
    return candidates
      .filter((command) => command.name.toLowerCase().includes(needle))
      .sort((left, right) => {
        const leftPrefix = left.name.toLowerCase().startsWith(needle) ? 0 : 1;
        const rightPrefix = right.name.toLowerCase().startsWith(needle) ? 0 : 1;
        return leftPrefix !== rightPrefix ? leftPrefix - rightPrefix : left.name.localeCompare(right.name);
      });
  };

  const closeSlashMenu = (): void => {
    if (!slashMenu.open) return;
    slashMenu.open = false;
    slashMenu.items = [];
    remove(SLASH_MENU_ID);
  };

  /** Recomputes the slash menu from the composer's current text; called every time that text actually changes. */
  const updateSlashMenu = (text: string): void => {
    const token = slashToken(text);
    if (token === null) {
      slashMenu.dismissedFor = null;
      closeSlashMenu();
      return;
    }
    if (slashMenu.dismissedFor === text) return;
    const items = slashSuggestions(token);
    if (items.length === 0) {
      closeSlashMenu();
      return;
    }
    slashMenu.items = items;
    slashMenu.index = Math.min(slashMenu.index, items.length - 1);
    present(
      SLASH_MENU_ID,
      true,
      "dock",
      () => ({ id: SLASH_MENU_ID, k: "slashMenu", p: { items, index: slashMenu.index } }),
      "dock/editor",
    );
    put(SLASH_MENU_ID, { items, index: slashMenu.index });
    slashMenu.open = true;
  };

  /**
   * Applies the highlighted (or clicked) command: a redirected command (today, /model and /thinking) opens its own
   * dock popup directly instead of just prefilling the composer, so one Enter is enough - the same path a user
   * typing the whole command and pressing Enter without ever opening the menu already takes.
   */
  const pickSlashCommand = (index: number): void => {
    const item = slashMenu.items[index];
    if (item === undefined) return;
    slashMenu.dismissedFor = null;
    closeSlashMenu();
    const redirect = SLASH_REDIRECTS.get(`/${item.name}`);
    if (redirect !== undefined) {
      uiContext?.ui.setEditorText?.("");
      redirect();
      return;
    }
    uiContext?.ui.setEditorText?.(`/${item.name} `);
    syncEditor();
  };

  /**
   * A pasted image becomes an `[Image #N]` marker right in the composer's own text (the TUI's own
   * `insertImageMarker()`); the actual bytes live only in the TUI session controller's private `pendingImages` map,
   * with no extension-facing accessor, so this reads the one signal reachable here - the marker text itself - to
   * show each one as a labeled card instead of leaving it as bracket noise in the middle of the message.
   */
  const IMAGE_MARKER_RE = /\[Image #(\d+)(?:,[^\]\n]*)?\]/g;

  const attachmentsOf = (text: string): { id: string; label: string }[] =>
    [...text.matchAll(IMAGE_MARKER_RE)].map((match) => {
      const number = match[1] ?? "";
      return { id: number, label: `Image #${number}` };
    });

  const updateAttachments = (text: string): void => {
    const items = attachmentsOf(text);
    present(
      ATTACHMENTS_ID,
      items.length > 0,
      "dock",
      () => ({ id: ATTACHMENTS_ID, k: "attachments", p: { items } }),
      "dock/editor",
    );
    put(ATTACHMENTS_ID, { items });
  };

  /** The one edit an extension can make to a pending attachment: drop its marker back out of the composer text. */
  const removeAttachment = (markerId: string): void => {
    if (uiContext === null || !/^\d+$/.test(markerId)) return;
    const text = uiContext.ui.getEditorText?.() ?? "";
    const marker = new RegExp(`\\[Image #${markerId}(?:,[^\\]\\n]*)?\\]\\s*`);
    const next = text.replace(marker, "");
    if (next === text) return;
    uiContext.ui.setEditorText?.(next);
    // syncEditor() reads the text straight back from the host; this updates the attachment row from the value just
    // sent instead, in case that read-back does not happen synchronously.
    updateAttachments(next);
    syncEditor();
  };

  const syncEditor = (): void => {
    if (!opened || uiContext === null) return;
    const text = uiContext.ui.getEditorText?.() ?? "";
    const pendingKeys = pendingCursorKeys.splice(0);
    const cursor = resolveEditorCursor({
      text,
      lastText: lastEditor,
      lastCursor,
      pendingKeys,
      ui: uiContext.ui,
      tui: hostTui,
    });
    if (text === lastEditor && cursor === lastCursor) return;
    lastEditor = text;
    lastCursor = cursor;
    setProps("dock/editor", { text, cursor });
    // Order matters: each present()s with before:"dock/editor", so calling this first keeps the attachment row
    // above the transient slash menu, which then sits right against the composer.
    updateAttachments(text);
    updateSlashMenu(text);
  };

  const scheduleEditorSync = (): void => {
    if (editorSyncTimer !== null) return;
    editorSyncTimer = setTimeout(() => {
      editorSyncTimer = null;
      syncEditor();
    }, 8);
  };

  const put = (id: string, props: Record<string, unknown>): void => {
    const node = find(id);
    if (node === undefined) return;
    const changed = Object.fromEntries(
      Object.entries(props).filter(([key, value]) => JSON.stringify(node.p[key]) !== JSON.stringify(value)),
    );
    if (Object.keys(changed).length > 0) setProps(id, changed);
  };

  const present = (id: string, wanted: boolean, parent: string, node: () => Node, before: string | null): void => {
    const there = find(id) !== undefined;
    if (wanted && !there) add(parent, node(), before);
    else if (!wanted && there) remove(id);
  };

  const addQuestion = (requestId: string, request: Record<string, unknown>): void => {
    const parent = currentTurn ?? "main";
    const id = `${parent}/${nextId("ask")}`;
    pendingQuestions.set(requestId, id);
    undrawn.set(id, Infinity);
    add(parent, askUserQuestionNode(id, request));
  };

  const questions = questionKeys({
    focused: () => focusedComponent(hostTui),
    looks: sight.looks,
    cardOf: (requestId) => pendingQuestions.get(requestId),
    props: (cardId) => find(cardId)?.p,
    mount: addQuestion,
    answer: (cardId, answers) => {
      // Sent even when it is what the program held already: a card keeps its own click until then.
      setProps(cardId, { answers });
      undrawn.set(ANSWERS, Infinity);
      hostTui?.requestRender?.();
    },
    shown: () => !undrawn.has(ANSWERS),
    drawn: (cardId) => !undrawn.has(cardId),
    composed: () => uiContext?.ui.getEditorText?.() ?? "",
    compose: (text) => {
      uiContext?.ui.setEditorText?.(text);
      scheduleEditorSync();
    },
    say: (text) => {
      const note = (): Node => ({ id: QUESTION_NOTE, k: "text", p: { text, tone: "warn" } });
      present(QUESTION_NOTE, text !== "", "dock", note, "dock/editor");
      put(QUESTION_NOTE, { text });
    },
    tell: (text) => uiContext?.ui.notify?.(text, "info"),
  });

  const account = (usage: unknown): void => {
    const counts = (usage ?? {}) as {
      input?: unknown;
      cacheRead?: unknown;
      cacheWrite?: unknown;
      cost?: { total?: unknown };
    };
    spent.cost += finite(counts.cost?.total);
    spent.input += finite(counts.input);
    spent.cacheRead += finite(counts.cacheRead);
    spent.cacheWrite += finite(counts.cacheWrite);
  };

  const modelChoices = (ctx: ExtensionContext) => {
    const scoped = ctx.scopedModels.map((entry) => entry.model);
    const home = ctx.model?.provider;
    const rank = (provider: string): number => (provider === home ? 0 : 1);
    return [...(scoped.length > 0 ? scoped : ctx.modelRegistry.getAvailable())]
      .sort(
        (a, b) =>
          rank(a.provider) - rank(b.provider) || a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id),
      )
      .map((model) => ({
        value: `${model.provider}/${model.id}`,
        label: shortModelName(model.name ?? model.id),
        detail: model.id,
        group: model.provider,
      }));
  };

  const goalLine = (ctx: ExtensionContext): string => {
    if (ctx.goalStoreFile === undefined) return "";
    try {
      const goal = JSON.parse(readFileSync(ctx.goalStoreFile, "utf8")).goal as
        { objective?: unknown; status?: unknown } | undefined;
      if (goal === undefined || goal === null || goal.status !== "active" || typeof goal.objective !== "string") {
        return "";
      }
      const first = (goal.objective.split("\n").find((line) => line.trim() !== "") ?? "").trim();
      if (first === "") return "";
      return first.length > GOAL_TEXT_CHARS ? `${first.slice(0, GOAL_TEXT_CHARS)}...` : first;
    } catch {
      return "";
    }
  };

  const refreshChrome = (): void => {
    const ctx = sessionCtx;
    if (!opened || ctx === null) return;
    const model = ctx.model;
    const everyModel = modelChoices(ctx);
    const options = everyModel.filter((option) => matchesQuery(option, picker.query));
    const providers = [...new Set(everyModel.map((option) => option.group))];
    if (picker.open && !options.some((option) => option.value === picker.active)) {
      picker.active = options[0]?.value ?? "";
    }
    put(MODEL_ID, {
      value: model === undefined ? "" : `${model.provider}/${model.id}`,
      shown: model === undefined ? "" : shortModelName(model.name ?? model.id),
      shownIcon: model === undefined ? "" : providerIcon(model.provider),
      options,
      search: true,
      open: picker.open,
      query: picker.query,
      cursor: picker.cursor,
      active: picker.active,
      total: everyModel.length,
      placeholder: "Search models",
      empty: "No models match",
      groupIcons: Object.fromEntries(providers.map((provider) => [provider, providerIcon(provider)])),
      groupLabels: Object.fromEntries(providers.map((provider) => [provider, PROVIDER_NAME[provider] ?? provider])),
    });

    const levels = model === undefined ? ["off"] : getSupportedThinkingLevels(model);
    put(THINK_ID, {
      value: ctx.thinkingLevel ?? "off",
      options: levels.map((level) => ({ value: level, label: level, icon: "brain" })),
      disabled: levels.length > 1 ? false : "This model does not think",
    });

    const usage = ctx.getContextUsage();
    const window = usage?.contextWindow ?? model?.contextWindow ?? 0;
    const tokens = usage?.tokens ?? null;
    const fraction = tokens !== null && window > 0 ? Math.min(tokens / window, 1) : null;
    put("dock/bar/ctx", {
      value: fraction,
      label: fraction === null ? "-" : `${Math.round(fraction * 100)}%`,
      title: tokens === null ? "Context unknown" : `Context ${fmtTokens(tokens)} of ${fmtTokens(window)}`,
    });

    const billed = spent.input + spent.cacheRead + spent.cacheWrite;
    put("dock/bar/cache/t", { text: billed > 0 ? `${Math.round((spent.cacheRead / billed) * 100)}%` : "-" });
    put("dock/bar/cost", { text: fmtMoney(spent.cost) });
    put("dock/bar/tps/t", { text: tps === null ? "- tok/s" : `${Math.round(tps)} tok/s` });
    present("dock/bar/git", branch !== "", "dock/bar/pick", () => stat("dock/bar/git", "git", branch, true), null);
    put("dock/bar/git/t", { text: branch });

    const goal = goalLine(ctx);
    present("dock/goal", goal !== "", "dock/bar/badges", () => goalBadge(goal), null);
    put("dock/goal", { text: goal });
    refreshActivity();
    put("dock/editor", { focused: !picker.open });
  };

  const openModelPicker = (): void => {
    picker.open = true;
    picker.query = "";
    picker.cursor = 0;
    const model = sessionCtx?.model;
    picker.active = model === undefined ? "" : `${model.provider}/${model.id}`;
    refreshChrome();
  };

  const openThinkPicker = (): void => {
    put(THINK_ID, { open: true });
    refreshChrome();
  };

  const addNotice = (text: string, tone: NoticeTone = "muted"): string => {
    const id = `main/${nextId("nt")}`;
    add("main", { id, k: "text", p: { text, tone } });
    return id;
  };

  const slashHost: SlashHost = {
    pi,
    session: () => sessionCtx,
    notice: addNotice,
    addCard: (node) => add("main", node),
    setText,
    setProps,
    remove,
    exists: (id) => find(id) !== undefined,
    nextId,
    setEditorText: (text) => uiContext?.ui.setEditorText?.(text),
    runCommand: (verb, arg = "") => {
      pi.sendUserMessage(`/${ACTION_COMMAND} ${verb} ${arg}`.trimEnd(), { expandPromptTemplates: true });
    },
  };
  const slashModules: readonly SlashModule[] = [
    createCoreSlash(slashHost),
    createSessionSlash(slashHost),
    createAuthSlash(slashHost),
  ];
  const slashActions = new Map(slashModules.flatMap((module) => [...(module.actions ?? [])]));

  // /settings has no DSP-native equivalent yet (no extension->client navigation op exists), so it keeps today's
  // raw-ANSI-overlay behavior; a command only gets a native surface once a module redirects it.
  // A Map, not a plain object: an object literal lookup also resolves an inherited Object.prototype property (a
  // composer message of literally "constructor" or "__proto__" would otherwise match and get swallowed).
  const SLASH_REDIRECTS = new Map<string, () => void>([
    ["/model", openModelPicker],
    ["/thinking", openThinkPicker],
    ["/reasoning", openThinkPicker],
    ["/efforts", openThinkPicker],
    ...slashModules.flatMap((module) => [...(module.redirects ?? [])]),
  ]);

  const refreshBranch = async (): Promise<void> => {
    const ctx = sessionCtx;
    if (ctx === null) return;
    const run = (args: string[]) => pi.exec("git", args, { cwd: ctx.cwd, timeout: 3000 }).catch(() => null);
    const head = await run(["rev-parse", "--abbrev-ref", "HEAD"]);
    let name = head?.code === 0 ? head.stdout.trim() : "";
    if (name === "HEAD") name = (await run(["rev-parse", "--short", "HEAD"]))?.stdout.trim() ?? "";
    if (name === branch) return;
    branch = name;
    refreshChrome();
  };

  const tick = (): void => {
    write("o", { id: SURFACE, adopt: true });
    ticks += 1;
    questions.showWaiting();
    // An empty change is still answered: while a question waits, this tells within seconds whether a view draws it.
    if (pendingQuestions.size > 0) setProps("dock/editor", {});
    syncEditor();
    refreshChrome();
    if (ticks % 7 === 1) void refreshBranch();
  };

  const publish = (): void => {
    releaseFrame();
    structural.length = 0;
    propUpdates.clear();
    textUpdates.clear();
    write("o", { id: SURFACE, mode: "inline", title: "omo", role: "omo.session", chat: true });
    for (const id of blobs.keys()) writeBlob(id);
    for (const section of surface.c) structural.push(["add", section.id, SURFACE, null, structuredClone(section)]);
    schedule();
  };

  const replay = (entries: readonly any[], bill: boolean): void => {
    for (const entry of entries) {
      if (entry?.type !== "message") continue;
      const text = textOf(entry.message?.content);
      if (entry.message?.role === "user" && text !== "") addUser(text, imagesOf(entry.message?.content));
      else if (entry.message?.role === "assistant" && text !== "") addAssistant(text);
      if (bill && entry.message?.role === "assistant") account(entry.message?.usage);
    }
  };

  const open = async (): Promise<void> => {
    if (opened) return;
    surface.c = [
      { id: "main", k: "col", p: {}, c: [] },
      {
        id: "dock",
        k: "col",
        p: {},
        c: [
          {
            id: "dock/editor",
            k: "editor",
            p: { role: "omo.composer", text: "", cursor: 0, placeholder: "Message omo" },
            c: [],
          },
          {
            id: "dock/bar",
            k: "row",
            p: { wrap: true },
            c: [
              { id: "dock/bar/badges", k: "row", p: { wrap: true }, c: [] },
              {
                id: "dock/bar/pick",
                k: "row",
                p: { wrap: true },
                c: [
                  {
                    id: MODEL_ID,
                    k: "select",
                    p: {
                      variant: "quiet",
                      size: "sm",
                      aria: "Model",
                      fixed: true,
                      tabs: true,
                      search: true,
                      allLabel: "All",
                      value: "",
                      options: [],
                    },
                    c: [],
                  },
                  {
                    id: THINK_ID,
                    k: "select",
                    p: { variant: "quiet", size: "sm", fixed: true, aria: "Thinking level", value: "", options: [] },
                    c: [],
                  },
                ],
              },
              {
                id: "dock/bar/stats",
                k: "row",
                p: { wrap: true },
                c: [
                  stat("dock/bar/tps", "running", "- tok/s"),
                  stat("dock/bar/cache", "cache", "-"),
                  {
                    id: "dock/bar/ctx",
                    k: "meter",
                    p: {
                      style: "bar",
                      size: "sm",
                      width: 96,
                      value: null,
                      label: "-",
                      thresholds: { warn: 0.7, bad: 0.9 },
                    },
                    c: [],
                  },
                  { id: "dock/bar/cost", k: "text", p: { text: fmtMoney(0), tone: "dim" }, c: [] },
                ],
              },
            ],
          },
        ],
      },
    ];
    replay((await uiContextEntries()) ?? [], true);
    opened = true;
    publish();
    questions.showWaiting();
    syncEditor();
    refreshChrome();
    void refreshBranch();
    beacon = setInterval(tick, BEACON_MS);
  };

  let sessionEntries: (() => Promise<any[]>) | null = null;
  const uiContextEntries = async (): Promise<any[] | null> => (sessionEntries === null ? null : sessionEntries());

  const closePicker = (): void => {
    picker.open = false;
    picker.query = "";
    picker.cursor = 0;
    refreshChrome();
  };

  const stepActive = (step: number): void => {
    const ctx = sessionCtx;
    if (ctx === null) return;
    const shown = modelChoices(ctx).filter((option) => matchesQuery(option, picker.query));
    if (shown.length === 0) return;
    const at = shown.findIndex((option) => option.value === picker.active);
    picker.active = shown[(at + step + shown.length) % shown.length]?.value ?? picker.active;
  };

  const choosePicked = (): void => {
    const [provider, ...rest] = picker.active.split("/");
    const model = picker.active === "" ? undefined : sessionCtx?.modelRegistry.find(provider ?? "", rest.join("/"));
    closePicker();
    if (model !== undefined) void pi.setModel(model).then(refreshChrome);
  };

  /**
   * The key a chunk of terminal input stands for, as the plain bytes a legacy terminal sends. A terminal in the kitty
   * keyboard mode sends Escape, Enter and modified keys as `CSI code ; mods : event u`, and each release as well, so
   * those are read here; a release is no key at all.
   */
  const keyOf = (data: string): string | null => {
    const kitty = /^\u001b\[(\d+)(?:;(\d+)(?::(\d+))?)?(?:;[\d:]+)?u$/.exec(data);
    if (kitty === null) return data;
    if (kitty[3] === "3") return null;
    const code = Number(kitty[1]);
    const ctrl = (Number(kitty[2] ?? 1) - 1) & 4;
    if (ctrl !== 0) return code >= 97 && code <= 122 ? String.fromCharCode(code - 96) : "";
    if (code === 27) return "\u001b";
    if (code === 13) return "\r";
    if (code === 127) return "\u007f";
    return code >= 32 ? String.fromCodePoint(code) : "";
  };

  /** While the model picker is open every key edits its search or moves in it, so none reaches the composer. */
  const pickerKey = (input: string): void => {
    const data = keyOf(input);
    if (data === null) return;
    const typed = picker.query;
    switch (data) {
      case "\u001b":
        closePicker();
        return;
      case "\r":
      case "\n":
        choosePicked();
        return;
      case "\u007f":
      case "\b":
        if (picker.cursor > 0) {
          picker.query = typed.slice(0, picker.cursor - 1) + typed.slice(picker.cursor);
          picker.cursor -= 1;
        }
        break;
      case `${ESC}[3~`:
        picker.query = typed.slice(0, picker.cursor) + typed.slice(picker.cursor + 1);
        break;
      case `${ESC}[D`:
        picker.cursor = Math.max(0, picker.cursor - 1);
        break;
      case `${ESC}[C`:
        picker.cursor = Math.min(typed.length, picker.cursor + 1);
        break;
      case `${ESC}[H`:
      case `${ESC}[1~`:
        picker.cursor = 0;
        break;
      case `${ESC}[F`:
      case `${ESC}[4~`:
        picker.cursor = typed.length;
        break;
      case `${ESC}[A`:
        stepActive(-1);
        break;
      case `${ESC}[B`:
        stepActive(1);
        break;
      case "\u0015":
        picker.query = "";
        picker.cursor = 0;
        break;
      default:
        if (!/[\u0000-\u001f\u007f]/.test(data)) {
          picker.query = typed.slice(0, picker.cursor) + data + typed.slice(picker.cursor);
          picker.cursor += data.length;
        }
    }
    if (picker.query !== typed) picker.active = "";
    refreshChrome();
  };

  /**
   * While the slash menu is open, Up/Down move its highlight, Enter/Tab accept it and Escape dismisses it, all
   * without reaching the composer; any other key (typing, backspace, arrows inside the text) passes through so
   * the message keeps editing normally and the menu's own contents stay driven by syncEditor's text diff.
   */
  const slashMenuKey = (input: string): boolean => {
    const data = keyOf(input);
    if (data === null) return true;
    switch (data) {
      case `${ESC}[A`:
        slashMenu.index = (slashMenu.index - 1 + slashMenu.items.length) % slashMenu.items.length;
        put(SLASH_MENU_ID, { index: slashMenu.index });
        return true;
      case `${ESC}[B`:
        slashMenu.index = (slashMenu.index + 1) % slashMenu.items.length;
        put(SLASH_MENU_ID, { index: slashMenu.index });
        return true;
      case "\r":
      case "\n":
      case "\t":
        pickSlashCommand(slashMenu.index);
        return true;
      case "\u001b":
        slashMenu.dismissedFor = lastEditor;
        closeSlashMenu();
        return true;
      default:
        return false;
    }
  };

  const onInput = (data: string): { consume: true } | undefined => {
    if (!data.startsWith(INTRODUCER) || !data.endsWith(ST)) {
      if (picker.open) {
        pickerKey(data);
        return { consume: true };
      }
      if (opened && questions.key(data)) return { consume: true };
      if (opened && slashMenu.open && slashMenuKey(data)) return { consume: true };
      if (opened && isEnterKey(data)) {
        const redirect = SLASH_REDIRECTS.get((uiContext?.ui.getEditorText?.() ?? "").trim());
        if (redirect !== undefined) {
          uiContext?.ui.setEditorText?.("");
          redirect();
          return { consume: true };
        }
      }
      if (opened) {
        if (pendingCursorKeys.length >= 64) pendingCursorKeys.shift();
        pendingCursorKeys.push(data);
        scheduleEditorSync();
      }
      return undefined;
    }
    const body = data.slice(INTRODUCER.length, data.length - ST.length);
    const verb = body.slice(0, 1);
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(body.slice(2));
    } catch {
      return { consume: true };
    }
    if (verb === "r" && json["r"] === "hello" && json["v"] === 1) {
      if (helloRetryTimer !== null) clearTimeout(helloRetryTimer);
      helloRetryTimer = null;
      active = true;
      void open();
    } else if (verb === "e" && json["ev"] === "ack") {
      for (const [what, frame] of undrawn) if (Number(json["s"]) >= frame) undrawn.delete(what);
      acked(json["s"]);
    } else if (verb === "e" && json["ev"] === "gone" && opened) {
      sight.answered();
      // A page loaded anew, or another device: it has drawn no card yet.
      for (const what of [...undrawn.keys(), ...pendingQuestions.values()]) undrawn.set(what, Infinity);
      publish();
    } else if (verb === "e" && slashModules.some((module) => module.event?.(json) === true)) {
      // A module drew the node this event came from, and handled it.
    } else if (
      verb === "e" &&
      json["ev"] === "change" &&
      json["id"] === MODEL_ID &&
      typeof json["value"] === "string"
    ) {
      const [provider, ...rest] = json["value"].split("/");
      const model = sessionCtx?.modelRegistry.find(provider ?? "", rest.join("/"));
      void (model === undefined ? Promise.resolve(false) : pi.setModel(model)).then(refreshChrome);
    } else if (
      verb === "e" &&
      json["ev"] === "pick" &&
      json["id"] === SLASH_MENU_ID &&
      typeof json["index"] === "number"
    ) {
      pickSlashCommand(json["index"]);
    } else if (
      verb === "e" &&
      json["ev"] === "remove" &&
      json["id"] === ATTACHMENTS_ID &&
      typeof json["item"] === "string"
    ) {
      removeAttachment(json["item"]);
    } else if (verb === "e" && json["ev"] === "toggle" && json["id"] === MODEL_ID) {
      if (json["open"] === true) openModelPicker();
      else {
        picker.open = false;
        refreshChrome();
      }
    } else if (
      verb === "e" &&
      json["ev"] === "change" &&
      json["id"] === THINK_ID &&
      typeof json["value"] === "string"
    ) {
      pi.setThinkingLevel(json["value"] as ThinkingLevel);
      refreshChrome();
    } else if (verb === "e" && json["ev"] === "toggle" && json["id"] === THINK_ID) {
      // Without this, the client's own close (a pick, or clicking away) never reaches the server's "open" prop - the
      // generic toggle handler below only ever writes "collapsed", so a later openThinkPicker()'s put() would see
      // "open" already true and skip writing it, leaving a once-closed picker unable to reopen via /thinking.
      if (json["open"] === true) openThinkPicker();
      else put(THINK_ID, { open: false });
    } else if (verb === "e" && json["ev"] === "toggle" && typeof json["id"] === "string") {
      const node = find(json["id"]);
      if (node !== undefined) node.p["collapsed"] = json["collapsed"] === true;
    } else if (
      verb === "e" &&
      json["ev"] === "change" &&
      typeof json["id"] === "string" &&
      isQuestionNode(json["id"])
    ) {
      // One "change" only carries the one question's own picked value (apps/web/src/dsp/kinds-chat.tsx's
      // Questions sends { item, value } per question), so a multi-question prompt accumulates every pick onto the
      // node's own answers map instead of overwriting the composer with just the latest one.
      const node = find(json["id"]);
      const item = json["item"];
      const previous = (node?.p["answers"] as Record<string, unknown> | undefined) ?? {};
      questions.picked(json["id"], typeof item === "string" ? { ...previous, [item]: json["value"] } : previous);
    } else if (
      verb === "e" &&
      json["ev"] === "action" &&
      json["act"] === "submit" &&
      typeof json["id"] === "string" &&
      isQuestionNode(json["id"])
    ) {
      // While a blocking question waits, omo's own question widget has the focus, and nothing an extension can send
      // resolves it: pi.sendUserMessage is refused mid-turn without a delivery mode and, with one, only queues behind
      // the question. So a lone single-select answer is typed into that widget as its choice number, once the widget
      // is confirmed to be showing this very question. Any other answer stays in the composer for the user to send.
      questions.submit(json["id"], json["value"]);
    }
    return { consume: true };
  };

  pi.events.on("ask-user:asked", (event: { request?: unknown }) => {
    const request =
      typeof event?.request === "object" && event.request !== null ? (event.request as Record<string, unknown>) : {};
    const requestId = askUserRequestId(request);
    if (requestId === "") return;
    questions.asked(requestId, request);
    if (opened && !pendingQuestions.has(requestId)) addQuestion(requestId, request);
  });

  pi.events.on("ask-user:closed", (event: { requestId?: unknown }) => {
    const requestId = typeof event?.requestId === "string" ? event.requestId : "";
    questions.closed(requestId);
    const id = pendingQuestions.get(requestId);
    if (id === undefined) return;
    pendingQuestions.delete(requestId);
    undrawn.delete(id);
    remove(id);
  });

  pi.registerCommand(ACTION_COMMAND, {
    description: "Runs a Doriterm surface action that needs a command context",
    handler: async (args, ctx) => {
      const [verb = "", ...rest] = args.trim().split(" ");
      await slashActions.get(verb)?.(ctx, rest.join(" "));
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    if (ctx.mode !== "tui" || process.env["DORITERM_DSP"] === "0") return;
    if (SWALLOWS_APC.some((name) => process.env[name])) return;
    uiContext = ctx as unknown as typeof uiContext;
    sessionCtx = ctx;
    sessionEntries = async () => ctx.sessionManager.getEntries() as unknown as any[];
    ctx.ui.onTerminalInput(onInput);
    ctx.ui.setWidget(
      "omo-dsp",
      (tui: { terminal: { write(data: string): void }; getFocusedComponent?: () => unknown }) => {
        hostTui = tui;
        if (terminal === null) {
          terminal = tui.terminal;
          // A session that starts with native-surfaces off never answers this first hello (the client gates its own
          // byte-parsing on that live toggle), so without a retry this surface could never activate even after the
          // user later turns the toggle on. Once active, open()'s own BEACON_MS broadcast makes a later off/on
          // toggle self-heal on its own, so this retry only ever matters for the one, first handshake.
          const hello = `${APC};q;${JSON.stringify({ q: "hello", v: [1], app: "omo", features: [] })}${ST}`;
          const sendHello = (): void => {
            emit(hello);
            helloRetryTimer = setTimeout(sendHello, HELLO_RETRY_MS);
          };
          // ESC[c only once: a terminal answers it even when it ignores the hello, and the answer reaches omo as input.
          emit(`${hello}${ESC}[c`);
          helloRetryTimer = setTimeout(sendHello, HELLO_RETRY_MS);
        }
        return { render: () => [], invalidate: () => {} };
      },
    );
  });

  pi.on("session_tree", async (_event, ctx) => {
    if (!opened) return;
    sessionCtx = ctx;
    for (const child of [...(find("main")?.c ?? [])]) remove(child.id);
    currentTurn = null;
    currentAssistant = null;
    toolIds.clear();
    thoughts.clear();
    replay(await ctx.sessionManager.getFullBranch(), false);
  });

  pi.on("message_start", async (event) => {
    if (!active) return;
    const text = textOf(event.message.content);
    if (event.message.role === "user") {
      addUser(text, imagesOf(event.message.content));
      lastEditor = "";
      lastCursor = 0;
      pendingCursorKeys.length = 0;
      setProps("dock/editor", { text: "", cursor: 0 });
    } else if (event.message.role === "assistant") currentAssistant = addAssistant(text);
    else for (const outcome of parseOutcomes(event.message)) addOutcome(outcome);
  });

  pi.on("message_update", async (event) => {
    if (!active || event.message.role !== "assistant" || currentAssistant === null) return;
    showAssistant(currentAssistant, event.message.content, true);
    if (streamStart === 0) streamStart = Date.now();
  });

  pi.on("message_end", async (event, ctx) => {
    if (!active || event.message.role !== "assistant" || currentAssistant === null) return;
    showAssistant(currentAssistant, event.message.content, false);
    sessionCtx = ctx;
    const usage = (event.message as { usage?: unknown }).usage;
    account(usage);
    const written = finite((usage as { output?: unknown } | undefined)?.output);
    const seconds = streamStart === 0 ? 0 : (Date.now() - streamStart) / 1000;
    if (written > 0 && seconds > 0.2) tps = written / seconds;
    streamStart = 0;
    refreshChrome();
  });

  pi.on("model_select", async (_event, ctx) => {
    sessionCtx = ctx;
    refreshChrome();
  });

  pi.on("thinking_level_select", async (_event, ctx) => {
    sessionCtx = ctx;
    refreshChrome();
  });

  pi.on("tool_execution_start", async (event) => {
    if (looksLikeSubagentTool(event.toolName) && !runsInBackground(event.args)) {
      activity.startForeground(event.toolCallId, subagentLabel(event.args, event.toolName));
    }
    if (!active) return;
    addTool(event.toolCallId, event.toolName, event.args);
  });

  pi.on("tool_execution_update", async (event) => {
    const id = toolIds.get(event.toolCallId);
    if (!active || id === undefined) return;
    setText(`${id}/out`, textOf((event.partialResult as { content?: unknown } | undefined)?.content));
  });

  pi.on("tool_execution_end", async (event) => {
    const id = toolIds.get(event.toolCallId);
    activity.endForeground(event.toolCallId);
    if (!active || id === undefined) return;
    setProps(id, { status: event.isError ? "error" : "done", collapsed: !event.isError });
    const result = (event.result as { content?: unknown } | undefined)?.content;
    setText(`${id}/out`, textOf(result));
    for (const image of imagesOf(result)) add(id, imageNode(id, image));
  });

  pi.on("agent_start", async () => {
    if (!active) return;
    add(
      "dock",
      {
        id: "dock/work",
        k: "row",
        p: {},
        c: [
          { id: "dock/work/s", k: "spinner", p: {} },
          { id: "dock/work/t", k: "text", p: { text: "working", tone: "dim" } },
        ],
      },
      "dock/editor",
    );
  });

  pi.on("agent_end", async () => {
    // A turn that ends without every tool call's own tool_execution_end firing (aborted mid-tool) would otherwise
    // leave that foreground subagent running forever, also when the dock opens only later; work the bus reports is not
    // the turn's to clear.
    activity.dropForeground();
    if (!active) return;
    remove("dock/work");
    refreshChrome();
    void refreshBranch();
  });

  pi.on("session_shutdown", async () => {
    if (editorSyncTimer !== null) clearTimeout(editorSyncTimer);
    editorSyncTimer = null;
    closing = true;
    if (flushTimer !== null) clearTimeout(flushTimer);
    flushTimer = null;
    if (helloRetryTimer !== null) clearTimeout(helloRetryTimer);
    helloRetryTimer = null;
    activity.dispose();
    if (!opened) return;
    if (beacon !== null) clearInterval(beacon);
    beacon = null;
    // The terminal answers every frame, and a late answer reaches the shell once omo is gone: wait for the one in flight.
    if (inflight) await new Promise<void>((resolve) => (idle = resolve));
    write("x", { id: SURFACE, keep: true });
  });
}
