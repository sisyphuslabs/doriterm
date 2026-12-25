/**
 * The page of a browser that only speaks WebDriver, such as Safari, in the form the cases take from Playwright: just the
 * calls they make. Keys and clicks go through the driver, so the browser makes real ones; the rest is asked in the page.
 */
import type { Page } from "@playwright/test";
import { writeFileSync } from "node:fs";

const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
/** WebDriver's names of keys that are no letters. */
const KEYS: Readonly<Record<string, string>> = { Enter: "\uE007", Meta: "\uE03D", Control: "\uE009", Shift: "\uE008" };

type Step =
  | { readonly by: "css"; readonly css: string; readonly visible: boolean }
  | { readonly by: "role"; readonly role: string; readonly name?: string | undefined; readonly exact: boolean }
  | { readonly by: "first" }
  | { readonly by: "or"; readonly steps: readonly Step[] };

export class Driver {
  readonly #base: string;
  #session = "";
  /** What the driver did not take, for the end of a run. */
  readonly heard: string[] = [];

  constructor(base: string) {
    this.#base = base;
  }

  async #call(method: string, path: string, given?: unknown): Promise<unknown> {
    const answer = await fetch(this.#base + path, {
      method,
      ...(given === undefined ? {} : { body: JSON.stringify(given), headers: { "content-type": "application/json" } }),
      signal: AbortSignal.timeout(120_000),
    });
    const { value } = (await answer.json()) as { value: unknown };
    if (answer.ok) return value;
    const { error, message } = Object(value) as { error?: string; message?: string };
    throw new Error(`the driver: ${error ?? answer.status}: ${String(message).split("\n")[0]}`);
  }

  async start(capabilities: unknown): Promise<unknown> {
    const made = (await this.#call("POST", "/session", { capabilities: { alwaysMatch: capabilities } })) as {
      sessionId: string;
      capabilities: unknown;
    };
    this.#session = `/session/${made.sessionId}`;
    await this.do("POST", "/timeouts", { script: 60_000, pageLoad: 90_000, implicit: 0 });
    return made.capabilities;
  }

  do(method: string, path: string, given?: unknown): Promise<unknown> {
    return this.#call(method, this.#session + path, given);
  }

  /** Runs the text of a function in the page with these values; a promise it gives is waited for. */
  async run(body: string, given: readonly unknown[]): Promise<unknown> {
    const script = `const done = arguments[arguments.length - 1]; const given = Array.prototype.slice.call(arguments, 0, -1);
Promise.resolve().then(() => (${body})(...given)).then((value) => done({ value }), (error) => done({ failed: String(error) }));`;
    const said = Object(await this.do("POST", "/execute/async", { script, args: given })) as {
      value?: unknown;
      failed?: string;
    };
    if (said.failed !== undefined) throw new Error(`in the page: ${said.failed}`);
    return said.value;
  }

  /** Each key down and up again, `delay` ms between one and the next. */
  async keys(keys: readonly string[], delay = 0): Promise<void> {
    const actions = keys.flatMap((key) => [
      { type: "keyDown", value: key },
      { type: "keyUp", value: key },
      ...(delay > 0 ? [{ type: "pause", duration: delay }] : []),
    ]);
    await this.do("POST", "/actions", { actions: [{ type: "key", id: "keyboard", actions }] });
  }

  async chord(modifier: string, key: string): Promise<void> {
    const held = KEYS[modifier] ?? modifier;
    const actions = [
      { type: "keyDown", value: held },
      { type: "keyDown", value: key },
      { type: "keyUp", value: key },
      { type: "keyUp", value: held },
    ];
    await this.do("POST", "/actions", { actions: [{ type: "key", id: "keyboard", actions }] });
  }
}

/** In the page: the elements a chain of steps names, as Playwright would find them for these cases. */
const FIND = `function find(root, steps) {
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const roles = { button: "button,[role=button]", link: "a[href],[role=link]", textbox: "textarea,input:not([type]),input[type=text],[role=textbox]", alertdialog: "[role=alertdialog]" };
  const saidBy = (el) => { const copy = el.cloneNode(true); for (const silent of copy.querySelectorAll("[aria-hidden=true]")) silent.remove(); return copy.textContent; };
  const nameOf = (el) => { const by = (el.getAttribute("aria-labelledby") || "").split(" ").filter(Boolean).map((id) => (document.getElementById(id) || {}).textContent || "").join(" "); return (by || el.getAttribute("aria-label") || saidBy(el) || el.title || "").replace(/\\s+/g, " ").trim(); };
  let found = [root];
  for (const step of steps) {
    if (step.by === "first") found = found.slice(0, 1);
    else if (step.by === "or") { const more = find(root, step.steps); found = [...new Set([...found, ...more])].sort((a, b) => (a.compareDocumentPosition(b) & 4 ? -1 : 1)); }
    else if (step.by === "css") found = found.flatMap((el) => [...el.querySelectorAll(step.css)]).filter((el) => !step.visible || shown(el));
    else found = found.flatMap((el) => [...el.querySelectorAll(roles[step.role] || "[role=" + step.role + "]")]).filter((el) => (step.role === "textbox" || shown(el)) && (step.name === undefined || (step.exact ? nameOf(el) === step.name : nameOf(el).toLowerCase().includes(step.name.toLowerCase()))));
  }
  return found;
}`;

interface Role {
  readonly name?: string;
  readonly exact?: boolean;
}
interface Wait {
  readonly timeout?: number;
}

class Found {
  readonly #page: WebDriverPage;
  readonly #steps: readonly Step[];

  constructor(page: WebDriverPage, steps: readonly Step[]) {
    this.#page = page;
    this.#steps = steps;
  }

  #with(...steps: readonly Step[]): Found {
    return new Found(this.#page, [...this.#steps, ...steps]);
  }
  locator(css: string): Found {
    return this.#with(cssStep(css));
  }
  getByRole(role: string, { name, exact = false }: Role = {}): Found {
    return this.#with({ by: "role", role, name, exact });
  }
  first(): Found {
    return this.#with({ by: "first" });
  }
  or(other: Found): Found {
    return this.#with({ by: "or", steps: other.#steps });
  }

  /** Runs `body` with the first element found, waiting for one. */
  async #first(body: string, given: readonly unknown[], timeout = 30_000): Promise<unknown> {
    const ask = (): Promise<unknown> =>
      this.#page.driver.run(
        `(steps, ...given) => { ${FIND}; const el = find(document, steps)[0]; if (el === undefined) return { none: true }; return Promise.resolve((${body})(el, ...given)).then((value) => ({ value })); }`,
        [this.#steps, ...given],
      );
    const deadline = Date.now() + timeout;
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- asked again until it is there
      await this.#page.answerQuestion();
      // oxlint-disable-next-line no-await-in-loop -- as above
      const said = Object(await ask()) as { none?: boolean; value?: unknown };
      if (said.none !== true) return said.value;
      if (Date.now() > deadline)
        throw new Error(`nothing found in ${timeout / 1000} s for ${JSON.stringify(this.#steps)}`);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await Bun.sleep(100);
    }
  }
  evaluate(work: (el: HTMLElement, given: never) => unknown, given?: unknown): Promise<unknown> {
    return this.#first(work.toString(), given === undefined ? [] : [given]);
  }
  async focus({ timeout }: Wait = {}): Promise<void> {
    await this.#first("(el) => { el.focus(); return null; }", [], timeout);
  }
  /** As Playwright does: while something lies over it, or it has just been drawn anew, it is tried again. */
  async click({ timeout = 30_000 }: Wait = {}): Promise<void> {
    const deadline = Date.now() + timeout;
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- one try after the other
      const failed = await this.#clickOnce(Math.max(deadline - Date.now(), 0)).then(
        () => undefined,
        (error: unknown) => error,
      );
      if (failed === undefined) return;
      if (Date.now() > deadline || !/intercepted|not interactable|stale|no such element/i.test(String(failed)))
        throw failed;
      // oxlint-disable-next-line no-await-in-loop -- as above
      await Bun.sleep(100);
    }
  }
  async #clickOnce(timeout: number): Promise<void> {
    const element = Object(
      await this.#first('(el) => { el.scrollIntoView({ block: "nearest" }); return el; }', [], timeout),
    ) as Record<string, string>;
    await this.#page.driver.do("POST", `/element/${element[ELEMENT]}/click`, {});
  }
  async innerText({ timeout }: Wait = {}): Promise<string> {
    return String(await this.#first("(el) => el.innerText", [], timeout));
  }
  async waitFor({ timeout }: Wait = {}): Promise<void> {
    await this.#first("() => null", [], timeout);
  }
  async allTextContents(): Promise<string[]> {
    return (await this.#page.driver.run(
      `(steps) => { ${FIND}; return find(document, steps).map((el) => el.textContent || ""); }`,
      [this.#steps],
    )) as string[];
  }
  async isVisible(): Promise<boolean> {
    return (await this.allTextContents()).length > 0;
  }
}

const cssStep = (css: string): Step => ({
  by: "css",
  css: css.replaceAll(":visible", ""),
  visible: css.includes(":visible"),
});

export class WebDriverPage {
  readonly driver: Driver;
  readonly keyboard: {
    readonly type: (text: string, how?: { delay?: number }) => Promise<void>;
    readonly press: (key: string) => Promise<void>;
  };
  #question: { found: Found; answer: (shown: Found) => Promise<unknown> } | undefined;
  #asking = false;
  readonly #first: string[] = [];
  readonly #listeners: ((message: { text: () => string }) => void)[] = [];

  constructor(driver: Driver) {
    this.driver = driver;
    this.keyboard = {
      type: (text, { delay = 0 } = {}) => driver.keys([...text], delay),
      press: (key) => driver.keys([KEYS[key] ?? key]),
    };
  }

  /** The cases' own page type: only what they call is there. */
  get asPage(): Page {
    return this as unknown as Page;
  }
  locator(css: string): Found {
    return new Found(this, [cssStep(css)]);
  }
  getByRole(role: string, how: Role = {}): Found {
    return new Found(this, [{ by: "role", role, name: how.name, exact: how.exact ?? false }]);
  }
  evaluate(work: (given: never) => unknown, given?: unknown): Promise<unknown> {
    return this.driver.run(work.toString(), given === undefined ? [] : [given]);
  }
  async goto(address: string): Promise<void> {
    await this.driver.do("POST", "/url", { url: address });
    await this.driver.run(
      "() => { const warned = (globalThis.inputCheckWarned = []); const { warn } = console; console.warn = (...said) => { warned.push(said.join(' ')); warn.apply(console, said); }; return null; }",
      [],
    );
    for (const work of this.#first)
      // oxlint-disable-next-line no-await-in-loop -- in the order given
      await this.driver.run(`() => { (${work})(); return null; }`, []);
  }
  async screenshot({ path }: { path: string }): Promise<void> {
    writeFileSync(path, Buffer.from(String(await this.driver.do("GET", "/screenshot")), "base64"));
  }

  /** What Playwright would hear from the page: only its warnings, asked for with every step. */
  on(event: string, heard: (message: { text: () => string }) => void): void {
    if (event === "console") this.#listeners.push(heard);
  }
  /** Runs once the page has loaded: a driver has no earlier moment. The pairing page opens no connection before that. */
  addInitScript(work: () => void): void {
    this.#first.push(work.toString());
  }
  addLocatorHandler(found: Found, answer: (shown: Found) => Promise<unknown>): void {
    this.#question = { found, answer };
  }

  async answerQuestion(): Promise<void> {
    if (this.#asking) return;
    this.#asking = true;
    try {
      const warned = (await this.driver.run("() => (globalThis.inputCheckWarned || []).splice(0)", [])) as string[];
      for (const text of warned) for (const heard of this.#listeners) heard({ text: () => text });
      if (this.#question !== undefined && (await this.#question.found.isVisible()))
        await this.#question.answer(this.#question.found);
    } finally {
      this.#asking = false;
    }
  }
}
