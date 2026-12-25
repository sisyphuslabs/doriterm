/**
 * An ordinary Safari window in place of a remote-controlled one: a person's keys come from the system, and the page is read
 * through Apple events. A window under Safari's own driver takes no such keys, and its page stood still for 15 s at a time
 * while the driver typed (#5362), which nobody at a keyboard may ever see.
 */
import { spawn } from "node:child_process";
import { readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Driver } from "./webdriver-page.ts";

/** Runs an AppleScript with these arguments, without holding up this program: our line runs in it. */
function osascript(lines: readonly string[], given: readonly string[] = [], limitMs = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("osascript", [...lines.flatMap((line) => ["-e", line]), ...given], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const limit = setTimeout(() => child.kill("SIGKILL"), limitMs);
    let [said, wrong] = ["", ""];
    child.stdout.on("data", (bytes: Buffer) => (said += bytes.toString()));
    child.stderr.on("data", (bytes: Buffer) => (wrong += bytes.toString()));
    child.on("close", (code) => {
      clearTimeout(limit);
      if (code === 0) resolve(said.trimEnd());
      else reject(new Error(`osascript: ${wrong.trim() || `ended with ${code}`}`));
    });
  });
}

const SYSTEM_KEYS: Readonly<Record<string, string>> = {
  "\uE007": "key code 36",
  "\uE009": "control down",
  "\uE03D": "command down",
  "\uE008": "shift down",
};
/** The word a found element is marked with, so that a click finds it again. */
const MARK = "data-input-check-found";

export class PersonDriver extends Driver {
  #asked = 0;

  constructor() {
    super("");
  }

  override async start(): Promise<unknown> {
    await osascript([
      'tell application "Safari"',
      "activate",
      'make new document with properties {URL:"about:blank"}',
      "set bounds of front window to {0, 25, 1200, 825}",
      "end tell",
    ]);
    const version = await osascript(['tell application "Safari" to version']);
    return { browserName: "Safari, by a person's keys", browserVersion: version };
  }

  #tell(script: string): Promise<string> {
    return osascript(
      ["on run argv", 'tell application "Safari" to do JavaScript (item 1 of argv) in document 1', "end run"],
      [script],
    );
  }

  override async run(body: string, given: readonly unknown[]): Promise<unknown> {
    const id = `asked${(this.#asked += 1)}`;
    const answers = "(globalThis.inputCheckAnswers ??= {})";
    // An element cannot leave the page: it is marked, and its mark is given.
    await this.#tell(
      `(() => { const keep = ${answers}; const mark = (value) => { if (!(value instanceof Element)) return value; value.setAttribute("${MARK}", "${id}"); return { "element-6066-11e4-a52e-4f735466cecf": "${id}" }; };
Promise.resolve().then(() => (${body})(...${JSON.stringify(given)})).then((value) => { keep.${id} = JSON.stringify({ value: mark(value) }); }, (error) => { keep.${id} = JSON.stringify({ failed: String(error) }); }); return ""; })()`,
    );
    const deadline = Date.now() + 60_000;
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- asked until the page has its answer
      const said = await this.#tell(
        `(() => { const keep = ${answers}; const said = keep.${id} ?? ""; delete keep.${id}; return said; })()`,
      );
      if (said !== "") {
        const { value, failed } = JSON.parse(said) as { value?: unknown; failed?: string };
        if (failed !== undefined) throw new Error(`in the page: ${failed}`);
        return value;
      }
      if (Date.now() > deadline) throw new Error("the page gives no answer");
      // oxlint-disable-next-line no-await-in-loop -- as above
      await Bun.sleep(50);
    }
  }

  override async do(method: string, path: string, given?: unknown): Promise<unknown> {
    if (path === "/url") return this.#open((given as { url: string }).url);
    if (path === "/screenshot") return this.#picture();
    const element = /^\/element\/(\w+)\/click$/.exec(path)?.[1];
    if (element !== undefined)
      return this.run(
        `(id) => { const el = document.querySelector('[${MARK}="' + id + '"]'); if (el === null) throw new Error("no such element"); el.click(); return null; }`,
        [element],
      );
    if (method === "DELETE") return osascript(['tell application "Safari" to close every document']);
    return null;
  }

  async #open(url: string): Promise<null> {
    await osascript(
      ["on run argv", 'tell application "Safari" to set URL of document 1 to (item 1 of argv)', "end run"],
      [url],
    );
    const deadline = Date.now() + 90_000;
    const { origin } = new URL(url);
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- asked until the page stands
      const state = await this.#tell('location.origin + " " + document.readyState').catch(() => "");
      if (state === `${origin} complete`) return null;
      if (Date.now() > deadline) throw new Error(`the page does not load: ${state}`);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await Bun.sleep(100);
    }
  }

  async #picture(): Promise<string> {
    const file = join(tmpdir(), `person-${process.pid}-${(this.#asked += 1)}.png`);
    await new Promise((resolve) => spawn("screencapture", ["-x", file], { stdio: "ignore" }).on("close", resolve));
    const picture = readFileSync(file).toString("base64");
    unlinkSync(file);
    return picture;
  }

  /** Into the window in front, wherever that is, as the keys of a keyboard go. */
  async #press(...lines: readonly string[]): Promise<void> {
    await osascript([
      'tell application "Safari" to activate',
      'tell application "System Events"',
      ...lines,
      "end tell",
    ]);
  }

  override async keys(keys: readonly string[], delay = 0): Promise<void> {
    const special = keys.length === 1 ? SYSTEM_KEYS[keys[0] ?? ""] : undefined;
    if (special !== undefined) return this.#press(special);
    await osascript(
      [
        "on run argv",
        'tell application "Safari" to activate',
        'tell application "System Events"',
        "repeat with one in characters of (item 1 of argv)",
        "keystroke one",
        `delay ${Math.max(delay, 25) / 1000}`,
        "end repeat",
        "end tell",
        "end run",
      ],
      [keys.join("")],
    );
  }

  override chord(modifier: string, key: string): Promise<void> {
    const held = { Meta: "command down", Control: "control down", Shift: "shift down" }[modifier] ?? "command down";
    return this.#press(`keystroke "${key}" using ${held}`);
  }
}
