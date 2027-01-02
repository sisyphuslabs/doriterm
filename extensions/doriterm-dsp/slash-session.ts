import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  SessionEntry,
  SessionTreeNode,
} from "@code-yeongyu/senpi";
import type { Node } from "./index.ts";
import { isId, type CommandAction, type SlashHost, type SlashModule } from "./slash.ts";

type Scope = "project" | "all";
type TreeFilter = ReturnType<ExtensionAPI["getSettings"]>["treeFilterMode"];
type Choice =
  | { readonly verb: "tree"; readonly entry: string; readonly leaf: string | null; readonly summarize: boolean }
  | { readonly verb: "fork" | "clone"; readonly entry: string }
  | { readonly verb: "new" }
  | { readonly verb: "resume"; readonly path: string; readonly scope: Scope };

interface Row {
  readonly label: string;
  readonly detail?: string;
  readonly selected?: boolean;
  readonly pick: () => void;
}

interface Button {
  readonly act: string;
  readonly text: string;
  readonly pick: () => void;
}

interface View {
  readonly id: string;
  readonly session: string;
  readonly rows: Map<string, () => void>;
  readonly buttons: Map<string, Button>;
}

const OUTCOMES: Record<Choice["verb"], string> = {
  tree: "Navigated to selected point",
  fork: "Forked to new session",
  clone: "Cloned to new session",
  new: "New session started",
  resume: "Resumed session",
};

const TREE_HIDDEN = new Set([
  "label",
  "context_edit",
  "custom",
  "model_change",
  "model_change_rejected",
  "thinking_level_change",
  "session_info",
]);

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .filter(
            (part): part is { type: "text"; text: string } => part?.type === "text" && typeof part.text === "string",
          )
          .map((part) => part.text)
          .join(" ")
      : "";

const preview = (text: string): string => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
};

const forkText = (entry: SessionEntry): string =>
  entry.type === "message" && entry.message.role === "user" ? preview(textOf(entry.message.content)) : "";

function treeRows(roots: readonly SessionTreeNode[], leaf: string | null, filter: TreeFilter) {
  const rows: { id: string; label: string; detail: string }[] = [];
  const stack = roots.toReversed().map((node) => ({ node, depth: 0 }));
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const { node, depth } = next;
    const { entry } = node;
    const childDepth = depth + Number(node.children.length > 1);
    for (const child of node.children.toReversed()) stack.push({ node: child, depth: childDepth });
    if (entry.type === "usage") continue;
    if (filter === "user-only" && !(entry.type === "message" && entry.message.role === "user")) continue;
    if (filter === "labeled-only" && node.label === undefined) continue;
    if (filter === "no-tools" && entry.type === "message" && entry.message.role === "toolResult") continue;
    if (filter !== "all" && filter !== "labeled-only" && TREE_HIDDEN.has(entry.type)) continue;
    let label: string = entry.type;
    let detail = "";
    if (entry.type === "message") {
      const message = entry.message;
      label = message.role === "toolResult" ? message.toolName : message.role;
      if (message.role === "user" || message.role === "assistant") detail = preview(textOf(message.content));
      if (
        message.role === "assistant" &&
        entry.id !== leaf &&
        detail === "" &&
        (message.stopReason === "stop" || message.stopReason === "toolUse")
      )
        continue;
    } else if (entry.type === "branch_summary") detail = preview(entry.summary);
    else if (entry.type === "custom_message") detail = preview(textOf(entry.content));
    rows.push({
      id: entry.id,
      label: `${"\u00a0\u00a0".repeat(Math.min(depth, 8))}${depth === 0 ? "" : "↳ "}${label}`,
      detail: [node.label === undefined ? "" : preview(node.label), detail].filter(Boolean).join(" · "),
    });
  }
  return rows;
}

export function createSessionSlash(host: SlashHost): SlashModule {
  let view: View | undefined;
  let pending: { readonly ticket: string; readonly session: string; readonly choice: Choice } | undefined;
  let running = false;

  function close(): void {
    if (view !== undefined) host.remove(view.id);
    view = undefined;
  }

  function draw(
    screen: View,
    content: { title: string; rows?: readonly Row[]; buttons?: readonly Button[]; empty?: string },
  ): void {
    const { id } = screen;
    const children: Node[] = [];
    if (content.rows !== undefined) {
      const list = `${id}/list`;
      let selected: string | undefined;
      const items = content.rows.map((row, i) => {
        const item = `${list}/${i}`;
        if (row.selected) selected = item;
        screen.rows.set(item, row.pick);
        return { id: item, k: "item", p: { label: row.label, detail: row.detail } };
      });
      children.push({ id: list, k: "list", p: { max: { lines: 10 }, selected, empty: content.empty }, c: items });
    }
    children.push({
      id: `${id}/buttons`,
      k: "buttons",
      c: [...(content.buttons ?? []), { act: "cancel", text: "Cancel", pick: close }].map((button) => {
        const buttonId = `${id}/${button.act}`;
        screen.buttons.set(buttonId, button);
        return { id: buttonId, k: "button", p: { text: button.text, actions: { click: `session=${button.act}` } } };
      }),
    });
    host.addCard({ id, k: "card", p: { head: content.title }, c: children });
  }

  function open(load: (screen: View, ctx: ExtensionContext) => void | Promise<void>): void {
    const ctx = host.session();
    if (ctx === null || running) return;
    pending = undefined;
    close();
    const screen: View = {
      id: `main/${host.nextId("session")}`,
      session: ctx.sessionManager.getSessionId(),
      rows: new Map(),
      buttons: new Map(),
    };
    view = screen;
    void (async () => {
      try {
        await load(screen, ctx);
      } catch {
        if (view !== screen) return;
        close();
        host.notice("Could not read session data", "warn");
      }
    })();
  }

  function send(session: string, choice: Choice): void {
    const ticket = host.nextId("pick");
    pending = { ticket, session, choice };
    close();
    host.runCommand(choice.verb, ticket);
  }

  function empty(message: string): void {
    close();
    host.notice(message);
  }

  function showTree(): void {
    open(async (screen, ctx) => {
      const tree = await ctx.sessionManager.getTree();
      if (view !== screen) return;
      const leaf = ctx.sessionManager.getLeafId();
      if (tree.length === 0) return empty("No entries in session");
      const settings = host.pi.getSettings();
      const entries = treeRows(tree, leaf, settings.treeFilterMode);
      draw(screen, {
        title: "Session tree",
        empty: "No entries match the current filter",
        rows: entries.map(({ id, label, detail }) => ({
          label,
          detail,
          selected: id === leaf,
          pick: () => {
            if (id === ctx.sessionManager.getLeafId()) return empty("Already at this point");
            if (settings.branchSummary?.skipPrompt === true) {
              send(screen.session, { verb: "tree", entry: id, leaf, summarize: false });
              return;
            }
            open((summary) =>
              draw(summary, {
                title: "Summarize branch?",
                buttons: [
                  {
                    act: "navigate",
                    text: "No summary",
                    pick: () => send(summary.session, { verb: "tree", entry: id, leaf, summarize: false }),
                  },
                  {
                    act: "summarize",
                    text: "Summarize",
                    pick: () => send(summary.session, { verb: "tree", entry: id, leaf, summarize: true }),
                  },
                ],
              }),
            );
          },
        })),
      });
    });
  }

  function showFork(): void {
    open(async (screen, ctx) => {
      const entries = (await ctx.sessionManager.getEntries()).flatMap((entry) => {
        const label = forkText(entry);
        return label === "" ? [] : [{ id: entry.id, label }];
      });
      if (view !== screen) return;
      if (entries.length === 0) return empty("No messages to fork from");
      draw(screen, {
        title: "Fork from Message",
        rows: entries.map(({ id, label }, i) => ({
          label,
          selected: i === entries.length - 1,
          pick: () => send(screen.session, { verb: "fork", entry: id }),
        })),
      });
    });
  }

  function startSession(verb: "new" | "clone"): void {
    const ctx = host.session();
    if (ctx === null || running) return;
    const manager = ctx.sessionManager;
    const session = manager.getSessionId();
    if (verb === "new") {
      send(session, { verb });
      return;
    }
    const entry = manager.getLeafId();
    if (entry === null) {
      pending = undefined;
      empty("Nothing to clone yet");
      return;
    }
    send(session, { verb, entry });
  }

  function sessions(ctx: ExtensionContext, scope: Scope) {
    const { SessionManager } = host.pi.engine;
    return scope === "project"
      ? SessionManager.list(ctx.cwd, ctx.sessionManager.getSessionDir())
      : SessionManager.listAll();
  }

  function showResume(scope: Scope): void {
    open(async (screen, ctx) => {
      const results = await sessions(ctx, scope);
      if (view !== screen) return;
      const current = ctx.sessionManager.getSessionFile();
      draw(screen, {
        title: scope === "project" ? "Resume session · Current project" : "Resume session · All projects",
        empty: "No sessions found",
        rows: results.map((session) => ({
          label: preview(session.name || session.firstMessage) || "Untitled session",
          detail: preview(session.firstMessage),
          selected: session.path === current,
          pick: () => send(screen.session, { verb: "resume", path: session.path, scope }),
        })),
        buttons: [
          {
            act: "scope",
            text: scope === "project" ? "All projects" : "Current project",
            pick: () => showResume(scope === "project" ? "all" : "project"),
          },
        ],
      });
    });
  }

  async function execute(ctx: ExtensionCommandContext, choice: Choice): Promise<void> {
    const manager = ctx.sessionManager;
    let apply: () => Promise<{ cancelled: boolean }>;
    if (choice.verb === "resume") {
      const target = (await sessions(ctx, choice.scope)).find((session) => session.path === choice.path);
      if (target === undefined) return void host.notice("Session is no longer available", "warn");
      apply = () => ctx.switchSession(target.path);
    } else if (choice.verb === "new") {
      apply = () => ctx.newSession();
    } else {
      const entry = await manager.getEntry(choice.entry);
      if (entry === undefined || (choice.verb === "fork" && forkText(entry) === "")) {
        return void host.notice("Session entry is no longer available", "warn");
      }
      if (choice.verb === "tree") {
        if (entry.id === manager.getLeafId()) return void host.notice("Already at this point");
        if (choice.leaf !== manager.getLeafId()) {
          return void host.notice("The session tree changed. Open /tree again.", "warn");
        }
        apply = () =>
          ctx.navigateTree(entry.id, {
            summarize: choice.summarize,
            ...(choice.leaf === null ? {} : { expectedLeafId: choice.leaf }),
          });
      } else if (choice.verb === "clone") {
        if (entry.id !== manager.getLeafId()) {
          return void host.notice("The session changed. Open /clone again.", "warn");
        }
        apply = () => ctx.fork(entry.id, { position: "at" });
      } else {
        apply = () => ctx.fork(entry.id);
      }
    }
    if (!ctx.isIdle()) return void host.notice("Wait for the current turn to finish before changing sessions.", "warn");
    const result = await apply();
    host.notice(result.cancelled ? `/${choice.verb} cancelled` : OUTCOMES[choice.verb]);
  }

  const action =
    (verb: Choice["verb"]): CommandAction =>
    async (ctx, arg) => {
      if (pending?.ticket !== arg || pending.choice.verb !== verb) {
        host.notice("Invalid or expired session selection", "warn");
        return;
      }
      const { choice, session } = pending;
      pending = undefined;
      running = true;
      try {
        if (ctx.sessionManager.getSessionId() !== session) {
          host.notice("The session changed. Open the picker again.", "warn");
        } else if (!ctx.isIdle()) {
          host.notice("Wait for the current turn to finish before changing sessions.", "warn");
        } else {
          await execute(ctx, choice);
        }
      } catch {
        host.notice(`Could not complete /${verb}`, "warn");
      } finally {
        running = false;
      }
    };

  const resume = () => showResume("project");
  return {
    redirects: new Map([
      ["/tree", showTree],
      ["/fork", showFork],
      ["/clone", () => startSession("clone")],
      ["/new", () => startSession("new")],
      ["/resume", resume],
      ["/sessions", resume],
    ]),
    actions: new Map<Choice["verb"], CommandAction>([
      ["tree", action("tree")],
      ["fork", action("fork")],
      ["clone", action("clone")],
      ["new", action("new")],
      ["resume", action("resume")],
    ]),
    event: (event) => {
      const screen = view;
      const id = event["id"];
      if (screen === undefined || !isId(id) || !host.exists(screen.id)) return false;
      if (id === `${screen.id}/list` && event["ev"] === "select") {
        const item = event["item"];
        if (isId(item)) screen.rows.get(item)?.();
        return true;
      }
      const button = screen.buttons.get(id);
      if (button === undefined || event["ev"] !== "action") return false;
      if (event["act"] === "session" && event["value"] === button.act) button.pick();
      return true;
    },
  };
}
