import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { endAgent } from "./agents.ts";
import { coreDoc, setCoreDoc } from "./core-doc.ts";
import { hcOn } from "./machine-switch.ts";

const AGENT = join(import.meta.dirname, "fake-permission-agent.ts");

export interface AskingAgent {
  readonly address: string;
  /** Every key the agent received, in order (`"1"`, `"\u001B"`, `"x"`, each character of pasted text). */
  readonly keys: () => readonly string[];
  /** The records of the terminal's approval document on the core. */
  readonly records: () => readonly Record<string, unknown>[];
  /** A person pressing `keys` in the terminal itself, past doriface. */
  readonly typeInTerminal: (...keys: string[]) => void;
  /** Has an agent started `later` ask now, without input into its terminal. */
  readonly ask: () => void;
  /** Each pty size the agent was resized to (SIGWINCH), as `<cols>x<rows>`, in order. */
  readonly winches: () => readonly string[];
  /** Ends the agent, removes its terminal and its approval document, and deletes its key log. */
  readonly end: () => void;
}

/** Starts the fake Claude Code prompt (its permission dialog by default) on the e2e host's core, in its own space. */
export function startAskingAgent(
  name: string,
  scenario: "permission" | "question" | "steps" | "multi" | "codex" | "keys" = "permission",
  when: "now" | "later" = "now",
): AskingAgent {
  const dir = mkdtempSync(join(tmpdir(), "df-approval-"));
  const log = join(dir, "keys.log");
  const out = hcOn("host", [
    "run",
    "--bg",
    "--name",
    name,
    "--label",
    "space=approval",
    "--",
    "bun",
    AGENT,
    log,
    scenario,
    ...(when === "later" ? ["later"] : []),
  ]);
  const started: unknown = JSON.parse(out);
  if (typeof started !== "object" || started === null || !("address" in started)) throw new Error(out);
  const address = String(started.address);
  const doc = `approval.${address}`;
  return {
    address,
    keys: () =>
      existsSync(log)
        ? readFileSync(log, "utf8")
            .split("\n")
            .filter((line) => line !== "")
            .map((line) => String(JSON.parse(line)))
        : [],
    records: () => {
      const got = coreDoc(doc);
      const value = typeof got === "object" && got !== null ? Reflect.get(got, "value") : undefined;
      const records = typeof value === "object" && value !== null ? Reflect.get(value, "records") : undefined;
      return Array.isArray(records) ? records : [];
    },
    typeInTerminal: (...keys) => void hcOn("host", ["keys", address, ...keys]),
    ask: () => writeFileSync(`${log}.go`, ""),
    winches: () =>
      existsSync(`${log}.winch`)
        ? readFileSync(`${log}.winch`, "utf8")
            .split("\n")
            .filter((line) => line !== "")
        : [],
    end: () => {
      endAgent("host", address);
      setCoreDoc(doc, null);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
