// Codex 0.179.0's network approval, recorded live (#5252): `codex` under hc on Linux, 200 columns by 120 rows, read with
// `hc read`. The model was a stand-in on the same computer that asked for one made-up command, so no account and no text
// of a real session are in it. Codex asks like this only where an administrator's requirements.toml switches its network
// proxy on. Rows are as read, right padding removed; a run of blank rows is written as its count; the working directory in
// the banner is shortened to `~/work`.

const blank = (count: number): string[] => Array.from({ length: count }, () => "");

/** Codex 0.179.0 asking for one host while a command waits for it. */
export const CODEX_NETWORK_179_SCREEN = [
  "",
  "  >_ OpenAI Codex (v0.179.0)",
  "     ~/work",
  "",
  "",
  "› Fetch the made-up fruit list.",
  "",
  "",
  "    ▸ Running curl -sS -m 20 https://example.com/fruit.csv",
  ...blank(97),
  '  Do you want to approve network access to "example.com"?',
  "",
  "  Environment: local",
  "",
  "  Reason: Network access to example.com requires approval",
  ...blank(3),
  "› 1. Yes, just this once (y)",
  "  2. Yes, and allow this host for this conversation (a)",
  "  3. Yes, and allow this host in the future (p)",
  "  4. No, and tell Codex what to do differently (esc)",
  "",
  "  Press enter to confirm or esc to cancel",
].join("\n");
