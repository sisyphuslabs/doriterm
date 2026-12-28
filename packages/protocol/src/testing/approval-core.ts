import type { ApprovalCore } from "../approval-live.ts";
import type { Terminal } from "../__generated__/hc-api.ts";
import type { JsonValue } from "../json.ts";

/**
 * One hc core as an approval sees it, in memory: `doc.set` is a compare-and-set that fails with a conflict when the
 * version moved (as hc 0.1.17 does, deletions keep their version), and every key press is logged per terminal.
 * Every call yields first, so concurrent answers interleave between their read and their write. `failNext` makes the
 * next calls of one method throw, as a dropped connection does.
 */
export class MemoryApprovalCore implements ApprovalCore {
  readonly pressed: { readonly address: string; readonly keys: readonly string[] }[] = [];
  /** Every text pasted and submitted with `send`, in order. */
  readonly sent: { readonly address: string; readonly text: string }[] = [];
  #afterKeys: string | undefined;
  /** Every document as it stood at the moment of each key press. */
  readonly docsAtPress: ReadonlyMap<string, JsonValue>[] = [];
  readonly #docs = new Map<string, { value: JsonValue; version: number }>();
  #terminal: Terminal;
  #screen: string;
  /** What stands above the screen, for a read that asks for history. */
  #above = "";
  readonly #failing = new Map<string, { after: number; times: number }>();

  constructor(terminal: Terminal, screen: string) {
    this.#terminal = terminal;
    this.#screen = screen;
  }

  /** The calls of `method` after the next `after` ones throw, `times` of them. */
  failNext(method: "terminal" | "screen" | "keys" | "send" | "doc" | "setDoc", times = 1, after = 0): void {
    this.#failing.set(method, { after, times });
  }

  #fail(method: string): void {
    const plan = this.#failing.get(method);
    if (plan === undefined || plan.times === 0) return;
    if (plan.after > 0) return void this.#failing.set(method, { after: plan.after - 1, times: plan.times });
    this.#failing.set(method, { after: 0, times: plan.times - 1 });
    throw new Error(`${method}: the connection dropped`);
  }

  show(terminal: Terminal, screen: string, above = ""): void {
    this.#terminal = terminal;
    this.#screen = screen;
    this.#above = above;
  }

  /** The screen the agent draws once the next keys are pressed (a typed row opening), with the same status. */
  showAfterKeys(screen: string): void {
    this.#afterKeys = screen;
  }

  async terminal(address: string): Promise<Terminal> {
    await Promise.resolve();
    this.#fail("terminal");
    if (address !== this.#terminal.address) throw new Error(`no terminal ${address}`);
    return this.#terminal;
  }

  async screen(address: string, history = 0): Promise<string> {
    await Promise.resolve();
    this.#fail("screen");
    if (address !== this.#terminal.address) throw new Error(`no terminal ${address}`);
    const above = history === 0 || this.#above === "" ? [] : this.#above.split("\n").slice(-history);
    return [...above, this.#screen].join("\n");
  }

  async keys(address: string, keys: readonly string[]): Promise<void> {
    await Promise.resolve();
    this.docsAtPress.push(new Map([...this.#docs].map(([key, doc]) => [key, doc.value])));
    this.#fail("keys");
    this.pressed.push({ address, keys });
    if (this.#afterKeys !== undefined) [this.#screen, this.#afterKeys] = [this.#afterKeys, undefined];
  }

  async send(address: string, text: string): Promise<void> {
    await Promise.resolve();
    this.#fail("send");
    this.sent.push({ address, text });
  }

  async doc(name: string, on: string | undefined): Promise<{ readonly value: JsonValue; readonly version: number }> {
    await Promise.resolve();
    this.#fail("doc");
    return this.#docs.get(`${on ?? ""}:${name}`) ?? { value: null, version: 0 };
  }

  async setDoc(name: string, on: string | undefined, value: JsonValue, version: number): Promise<"ok" | "conflict"> {
    await Promise.resolve();
    this.#fail("setDoc");
    const key = `${on ?? ""}:${name}`;
    const current = this.#docs.get(key)?.version ?? 0;
    if (current !== version) return "conflict";
    this.#docs.set(key, { value, version: current + 1 });
    return "ok";
  }

  docNames(): readonly string[] {
    return [...this.#docs.keys()];
  }
}
