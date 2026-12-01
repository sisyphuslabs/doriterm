import type { Agent, ApprovalPrompt, Space, TerminalLine, WorkspaceTab } from "@doriface/ui";

/** Fixture data for the landing's app mockups: terminals and coding agents only, as the product is a terminal. */
export const SPACES: readonly Space[] = [
  { id: "api", name: "api-server", tabs: 3, attention: "blocked" },
  { id: "web", name: "web-client", tabs: 2, attention: "working" },
];

/** Spaces on the second machine, listed under its own header. */
export const BOX_SPACES: readonly Space[] = [
  { id: "infra", name: "infra", tabs: 1, attention: "done" },
  { id: "notes", name: "release-notes", tabs: 1, attention: "idle" },
];

/** The file open in the viewer beside the terminal: read-only, from the space root, with its change mark. */
export const VIEWER_PATH = "/home/you/api-server/db/migrations/0042_session_keys.sql";
export const VIEWER_ROOT = "/home/you/api-server";
export const VIEWER_TEXT = new TextEncoder().encode(
  [
    "-- 0042: session keys replace legacy tokens",
    "begin;",
    "",
    "alter table sessions",
    "  add column key_id uuid references session_keys(id);",
    "",
    "update sessions s",
    "   set key_id = k.id",
    "  from session_keys k",
    " where k.user_id = s.user_id;",
    "",
    "alter table sessions",
    "  drop column legacy_token;",
    "",
    "create index sessions_key_id_idx",
    "  on sessions (key_id);",
    "",
    "commit;",
  ].join("\n"),
);

/** The answer card on the phone: the agent's own question and options, as Claude Code asks before a command. */
export const APPROVAL: ApprovalPrompt = {
  agent: "Claude Code",
  kind: "permission",
  asks: "wants to run",
  question: "Do you want to proceed?",
  command: "git push origin release",
  body: "",
  context: [],
  files: [],
  multi: false,
  options: [
    { id: "1", label: "Yes", keys: ["1"], declines: false, typed: false },
    { id: "2", label: "Yes, and don't ask again for git push", keys: ["2"], declines: false, typed: false },
    { id: "3", label: "No, and say what to change", keys: ["3"], declines: true, typed: false },
  ],
  cancel: { key: "Escape", label: "Cancel" },
};

export const DEPLOY_LINES: readonly TerminalLine[] = [
  [{ text: "~/website ", color: 4 }, { text: "release", color: 5 }, { text: " $ claude" }],
  [{ text: "● ", color: 3 }, { text: "Running " }, { text: "bun run deploy --env production", bold: true }],
  [{ text: "  ✓ build   ", color: 2 }, { text: "passed" }],
  [{ text: "  ✓ tests   ", color: 2 }, { text: "passed  128/128" }],
  [{ text: "  ✓ bundle  ", color: 2 }, { text: "1.42 MB " }, { text: "(-3%)", dim: true }],
  [],
  [{ text: "● ", color: 3 }, { text: "Pushing the release branch." }],
];

export const AGENTS_NEEDS_YOU: readonly Agent[] = [
  { id: "a1", name: "OmO", detail: "approve migration", status: "blocked", age: "2m" },
];
export const AGENTS_DONE: readonly Agent[] = [
  { id: "a2", name: "Codex", detail: "sync tests", status: "done", age: "6m" },
];
export const AGENTS_WORKING: readonly Agent[] = [
  { id: "a3", name: "Claude Code", detail: "web-client", status: "working", age: "<1m" },
  { id: "a4", name: "Codex", detail: "terraform plan", status: "working", machine: "build-box", age: "12m" },
];
export const AGENTS_IDLE: readonly Agent[] = [
  { id: "a5", name: "shell", detail: "release-notes", status: "idle", age: "1h" },
];

export const TABS: readonly WorkspaceTab[] = [
  { id: "t1", title: "OmO", status: "blocked" },
  { id: "t2", title: "Codex", status: "done" },
  { id: "t3", title: "Claude Code", status: "working" },
];

export const OMO_LINES: readonly TerminalLine[] = [
  [{ text: "~/api-server ", color: 4 }, { text: "main", color: 5 }, { text: " $ omo" }],
  [{ text: "● ", color: 3 }, { text: "Reading migrations/0042_session_keys.sql" }],
  [{ text: "● ", color: 3 }, { text: "Running " }, { text: "bun test db/", bold: true }],
  [{ text: "  ✓ 41 passed", color: 2 }, { text: "  " }, { text: "1.82s", dim: true }],
  [],
  [{ text: "  This migration drops " }, { text: "sessions.legacy_token", color: 3 }, { text: "." }],
  [{ text: "  Existing rows lose their old tokens" }],
  [{ text: "  and must sign in again." }],
  [],
  [{ text: "  Apply the migration to the staging database?", bold: true }],
  [
    { text: "  ❯ ", color: 6 },
    { text: "1. Yes, apply it", color: 6 },
  ],
  [{ text: "    2. No, explain the rollback first" }],
];

export const CODEX_LINES: readonly TerminalLine[] = [
  [{ text: "~/api-server ", color: 4 }, { text: "sync", color: 5 }, { text: " $ codex" }],
  [{ text: "• ", color: 4 }, { text: "Ran " }, { text: "bun test src/sync", bold: true }],
  [],
  [{ text: " PASS ", color: 2, bold: true }, { text: " src/sync/queue.test.ts" }],
  [{ text: " PASS ", color: 2, bold: true }, { text: " src/sync/retry.test.ts" }],
  [{ text: " PASS ", color: 2, bold: true }, { text: " src/sync/limit.test.ts" }],
  [],
  [{ text: "Tests  " }, { text: "27 passed", color: 2 }, { text: " (27)" }],
  [{ text: "Time   3.18s", dim: true }],
  [],
  [{ text: "✓ Done.", color: 2 }],
  [{ text: "codex › ", color: 8 }],
];
