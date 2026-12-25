/** What is done to a terminal's line while a person types, pastes or sends a file, and what became of the input. */
import type { Page } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** The way to break this place's connection, and to bring it back. */
export interface Fault {
  readonly away: () => void;
  readonly back: () => void;
  /** Ends the connection in the middle of what is being sent. */
  readonly cutMidway: (how?: Midway) => Promise<void>;
  /** Ends it once `landed` holds. */
  readonly cutLanded?: (how: { readonly rate?: number | undefined; readonly landed: () => boolean }) => Promise<void>;
  /** Stops the whole network in the middle of what is being sent; `back` lets it go on with nothing lost. */
  readonly stopMidway?: (how: Midway) => Promise<void>;
  /** Connections to the relay so far. */
  readonly dials?: () => number;
  readonly atCut?: () => string;
  readonly dark?: () => void;
  /** Holds every byte both ways, on the same connections, until `back`. */
  readonly pause?: () => void;
  readonly cutNext?: (chunk: number, ms: number, told: (what: string) => void) => void;
  readonly lostOut?: () => readonly string[];
  /** This run's own core: how many terminals it has, and its end by force. */
  readonly core?: {
    readonly read: () => string[];
    readonly terminals: () => string;
    readonly kill: () => void;
    readonly replace?: () => Promise<void>;
  };
  /** This run's own host: ended by force, and started again on the same state. */
  readonly host?: { readonly kill: () => void; readonly again: () => Promise<void> };
  /** Bytes let out to the relay since the line was slowed. */
  readonly passed?: () => number;
  readonly onDial?: (heard: () => void) => void;
  readonly silence?: () => void;
}

export interface Midway {
  readonly rate?: number | undefined;
  readonly midway?: number;
  /** False: it only falls silent; new connections work. */
  readonly closes?: boolean;
}

export interface Place {
  readonly page: Page;
  /** The file the terminal's recorder writes. */
  readonly file: string;
  readonly fault: Fault;
  readonly say: (line: string) => void;
}

export interface Outcome {
  readonly ok: boolean;
  readonly arrived: string;
  readonly notices: readonly string[];
  readonly note?: string;
  /** How the terminal came into use again at the end, where that was tried. */
  readonly use?: string;
}

const PASTE_BYTES = 4_000_000;
/** Enough that some has arrived, far from the end. */
const MIDWAY_BYTES = 400_000;

export const until = async (what: string, ms: number, holds: () => boolean | Promise<boolean>): Promise<void> => {
  const deadline = Date.now() + ms;
  // oxlint-disable-next-line no-await-in-loop -- the condition is asked again until it holds
  while (!(await holds())) {
    if (Date.now() > deadline) throw new Error(`${what} did not happen in ${ms / 1000} s`);
    // oxlint-disable-next-line no-await-in-loop -- as above
    await Bun.sleep(25);
  }
};
export const came = (what: string, ms: number, holds: () => boolean | Promise<boolean>): Promise<boolean> =>
  until(what, ms, holds).then(
    () => true,
    () => false,
  );

/** The terminal's line ends are its own (a carriage return for Enter); a paste is compared by its text. */
export const received = (file: string): string =>
  existsSync(file) ? readFileSync(file, "latin1").replaceAll(/\r\n?/g, "\n") : "";
export const terminalOf = (page: Page) => page.locator("[data-terminal]:visible").first();

export async function type(page: Page, text: string, delay = 25): Promise<void> {
  await terminalOf(page).getByRole("textbox").focus({ timeout: 5_000 });
  await page.keyboard.type(text, { delay });
}

interface Seen {
  readonly at: number;
  readonly what: string;
  readonly unsent: boolean;
}

/**
 * Writes down, in the page, every change of its connection item and every notice about input. The page's own notice is
 * dismissed at once, so that a second one with the same words shows again; words elsewhere count once while they stand.
 */
const observe = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen: { at: number; what: string; unsent: boolean }[] = [];
    Reflect.set(globalThis, "inputCheckSeen", seen);
    let last = "";
    let standing = new Set<string>();
    setInterval(() => {
      const note = document.querySelector<HTMLElement>("[data-unsent-input]");
      const late = note?.innerText.trim().split("\n")[0] ?? "";
      if (note !== null && !standing.has(late))
        seen.push({ at: Date.now(), what: `${late} | ${note.title}`, unsent: true });
      // Closed at once; a notice that stays all the same counts once.
      if (note !== null) [...note.querySelectorAll<HTMLElement>("button")].at(-1)?.click();
      const words =
        /[^.\n]*(?:was not sent|may not have arrived|may not have been sent|were not sent|Not sent: )[^\n]*/gi;
      const others = (document.body.innerText.match(words) ?? []).filter((what) => what !== late);
      for (const what of others) if (!standing.has(what)) seen.push({ at: Date.now(), what, unsent: true });
      standing = new Set(note === null ? others : [...others, late]);
      const waiting = [...document.querySelectorAll<HTMLElement>('[role="status"]')]
        .map((item) => item.innerText.trim())
        .find((text) => /^(?:Reconnecting|Offline|Connecting)/.test(text));
      const now = waiting ?? (document.querySelector("[data-connected]") === null ? "says nothing" : "Connected");
      if (now !== last) seen.push({ at: Date.now(), what: (last = now), unsent: false });
    }, 50);
  });
const seenBy = (page: Page): Promise<Seen[]> =>
  page.evaluate(
    () =>
      (Reflect.get(globalThis, "inputCheckSeen") ?? []) as {
        at: number;
        what: string;
        unsent: boolean;
      }[],
  );

interface Notices {
  /** Every notice so far, each with its time. */
  readonly all: () => readonly Seen[];
  readonly words: () => readonly string[];
  readonly stop: () => Promise<void>;
}

/** Follows the page's notices about input, from now on. */
export async function watch({ page, say }: Place): Promise<Notices> {
  await observe(page);
  const all: Seen[] = [];
  let told = 0;
  const look = async (): Promise<void> => {
    const seen = await seenBy(page).catch(() => []);
    for (const item of seen.slice(told)) {
      say(`${item.unsent ? "NOTICE" : "page"} at ${new Date(item.at).toISOString().slice(11, 23)}: ${item.what}`);
      if (item.unsent) all.push(item);
    }
    told = Math.max(told, seen.length);
  };
  let on = true;
  const following = (async () => {
    // oxlint-disable-next-line no-unmodified-loop-condition -- `stop` ends it
    while (on) {
      // oxlint-disable-next-line no-await-in-loop -- one look after the other
      await look();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await Bun.sleep(200);
    }
  })();
  return {
    all: () => all,
    words: () => all.map(({ what }) => what.split(/ \| |\n/)[0]?.slice(0, 90) ?? ""),
    stop: async () => {
      on = false;
      await following;
      await look();
    },
  };
}

/** Resolves once nothing has come into the terminal for `ms`. */
async function quiet(file: string, ms: number): Promise<void> {
  let [size, grew] = [received(file).length, Date.now()];
  await came("quiet", 60_000, () => {
    const now = received(file).length;
    if (now !== size) [size, grew] = [now, Date.now()];
    return Date.now() - grew > ms;
  });
}

/**
 * Words typed at the end, a different one each time, until one arrives: the terminal is in use again. Only after five
 * seconds of quiet is anything read, so a word still on its way is not taken for lost. Answers what the terminal was given
 * without them, and what is wrong with them: one that is missing with no notice after it, twice, or in the wrong place.
 */
async function settled(
  { page, file, say }: Place,
  notices: Notices,
): Promise<{ readonly text: string; readonly note: string | undefined }> {
  const words: { word: string; at: number }[] = [];
  const again = await came("a later key", 60_000, async () => {
    const word = `END${words.length + 1};`;
    words.push({ word, at: Date.now() });
    await type(page, word).catch(() => undefined);
    return came("it arrives", 3_000, () => received(file).includes(word));
  });
  await quiet(file, 5_000);
  await notices.stop();
  const raw = received(file);
  say(
    `end words typed: ${words.map(({ word, at }) => `${word}@${new Date(at).toISOString().slice(11, 23)}`).join(" ")}`,
  );
  say(`the terminal was given ${raw.length} bytes, at the end ${JSON.stringify(raw.slice(-80))}`);
  const here = words.filter(({ word }) => raw.includes(word));
  const ending = here.map(({ word }) => word).join("");
  const silent = words.filter(
    ({ word, at }) => !raw.includes(word) && !notices.all().some((notice) => notice.at >= at),
  );
  const note = [
    again ? "" : "a later key did not arrive",
    silent.length === 0 ? "" : `LOST WITHOUT A NOTICE: ${silent.map(({ word }) => word).join(" ")}`,
    raw.endsWith(ending) ? "" : "the end words are IN PART, TWICE OR OUT OF ORDER",
  ]
    .filter(Boolean)
    .join("; ");
  return {
    text: raw.endsWith(ending) ? raw.slice(0, raw.length - ending.length) : raw,
    note: note === "" ? undefined : note,
  };
}

/** What it took until the terminal was in use again; `no` says why it is not. */
interface Use {
  readonly words: string;
  readonly no?: "takes no keys" | "not connected";
}
/** How often a person presses "Type on" before they give up. */
const PRESSES = 3;
/** One word for each try; none is a part of another, so it is known which one arrived. */
const AFTER = ["AFTER;", "AFTERA;", "AFTERF;", "AFTERT;"] as const;

/**
 * Types until a word arrives, as a person does who reads the page: once it says Connected, with "Type on" pressed where the
 * terminal is held, and pressed again where the word came too late and the terminal is held anew.
 */
async function usedAgain({ page, file, say }: Place): Promise<Use> {
  const held = page.locator("[data-held-input]:visible");
  const isHeld = async (): Promise<boolean> => (await held.count().catch(() => 0)) > 0;
  const connected = async (): Promise<boolean> =>
    (await seenBy(page).catch(() => [])).findLast(({ unsent }) => !unsent)?.what === "Connected";
  let presses = 0;
  let waited = 0;
  const said = (): string =>
    `after ${presses} ${presses === 1 ? "press" : "presses"}, waited ${(waited / 1_000).toFixed(1)} s for Connected`;
  const attempt = async (nth: number): Promise<Use> => {
    const from = Date.now();
    const isBack = await came("Connected", 60_000, connected);
    waited += Date.now() - from;
    if (!isBack) return { words: `NOT CONNECTED within 60 s, ${said()}`, no: "not connected" };
    if (await isHeld()) {
      if (presses === PRESSES) return { words: `held again ${said()}`, no: "takes no keys" };
      presses += 1;
      await held
        .getByRole("button", { name: "Type on", exact: true })
        .click({ timeout: 10_000 })
        .catch(() => say("Type on could not be pressed"));
      await came("the terminal is free", 5_000, async () => !(await isHeld()));
    }
    const word = AFTER[nth] ?? "";
    say(`typing ${word} ${said()}`);
    await type(page, word).catch(() => undefined);
    // Only the time with a connection counts: without one no key can arrive.
    let [left, last] = [30_000, Date.now()];
    let anew = false;
    await came("a key after Type on", 120_000, async () => {
      if (received(file).includes(word)) return true;
      anew = await isHeld();
      const now = Date.now();
      if (await connected()) left -= now - last;
      last = now;
      return anew || left <= 0;
    });
    if (received(file).includes(word)) return { words: `in use ${said()}` };
    if (anew && nth + 1 < AFTER.length) return attempt(nth + 1);
    return left <= 0 || anew
      ? { words: `no key arrives ${said()}`, no: "takes no keys" }
      : { words: `NOT CONNECTED for long enough, ${said()}`, no: "not connected" };
  };
  return attempt(0);
}

/**
 * The end of a round of the gate (gate.ts): what arrived of `whole`, whether a key typed now goes in behind the gap, and
 * whether the terminal takes keys again after "Type on".
 */
async function afterwards(place: Place, notices: Notices, whole: string): Promise<Outcome> {
  const { page, file, say } = place;
  const before = received(file);
  const isHeld = (await page.locator("[data-held-input]:visible").count()) > 0;
  await type(page, "BEHIND;").catch(() => undefined);
  const behind = await came("a key now", isHeld ? 5_000 : 30_000, () => received(file).includes("BEHIND;"));
  const use: Use = isHeld || !behind ? await usedAgain(place) : { words: "in use, never held" };
  await quiet(file, 3_000);
  await notices.stop();
  const raw = received(file);
  // The words of the end check, a part of one too where the line went as it was typed. No line of the paste has such letters.
  const text = raw.replace(/(?:BEHIND;)?[AFTER;]*$/, "");
  const numbers = text.match(/\d{8}:/g) ?? [];
  const twice = numbers.length - new Set(numbers).size;
  const part = text === whole ? "whole" : `the first ${text.length} of ${whole.length} bytes`;
  const wrong = [
    twice > 0 && `${twice} lines TWICE`,
    !whole.startsWith(text) && "WITH A GAP or out of order",
    text !== before && text.length > before.length && "more came later",
    text !== whole && behind && "a key went in BEHIND THE GAP",
    use.no === "takes no keys" && `the terminal TAKES NO KEYS any more: ${use.words}`,
  ].filter((each) => each !== false);
  say(`held: ${isHeld}; a key now arrived: ${behind}; at the end: ${use.words}`);
  // Nothing is known of its keys then. What was found wrong before that stays what it is.
  if (use.no === "not connected" && wrong.length === 0) throw new Error(use.words);
  const told = notices.words();
  return {
    ok: wrong.length === 0 && (text === whole || told.length > 0),
    arrived: part,
    notices: told,
    use: use.words,
    ...(wrong.length === 0 ? {} : { note: wrong.join("; ") }),
  };
}

export interface PasteCase {
  readonly bytes?: number;
  /** What the line lets out a second; all it can when absent. */
  readonly rate?: number;
  /** How much goes out before the line ends. */
  readonly midway?: number;
  /** `silent`: the line only stops passing anything, as when the network under it changed. `none`: it stays up. */
  readonly ends?: "cut" | "silent" | "none";
  /** The line ends only once so many bytes are in the terminal's file. */
  readonly landed?: number;
  /** How long the line stays away after a cut, in seconds. */
  readonly away?: number;
  /** The program prints all the time, so the page keeps hearing from the other side. */
  readonly talks?: boolean;
  /** Keys typed right behind the paste, while it is still going out. */
  readonly typed?: string;
}

export const pasted =
  ({
    bytes = PASTE_BYTES,
    rate,
    midway = MIDWAY_BYTES,
    ends = "cut",
    away = 5,
    talks = false,
    typed = "",
    landed,
  }: PasteCase) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    const lines = Array.from(
      { length: Math.floor(bytes / 64) },
      (_, at) => `${String(at).padStart(8, "0")}:${"x".repeat(54)}\n`,
    );
    const paste = lines.join("");
    /** A paste a second before this one; its text is not judged. */
    const firstBytes = Number(process.env["FIRST"] ?? "0");
    if (talks) {
      writeFileSync(`${file}.talk`, "");
      await Bun.sleep(500);
    }
    const notices = await watch(place);
    const ended =
      landed !== undefined && fault.cutLanded !== undefined
        ? fault.cutLanded({
            rate,
            // A small paste arrives in one piece or not at all: there the line ends with half of it out.
            landed: () =>
              bytes < 40_000 ? (fault.passed?.() ?? 0) >= bytes / 2 : received(file).length >= landed + firstBytes,
          })
        : fault.cutMidway({
            rate,
            midway: ends === "none" ? Number.POSITIVE_INFINITY : midway,
            closes: ends === "cut",
          });
    const give = async (what: string): Promise<void> => {
      await terminalOf(page).evaluate((terminal, text) => {
        const data = new DataTransfer();
        data.setData("text/plain", text);
        terminal
          .querySelector("textarea, [role=textbox]")
          ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      }, what);
      // The program reads raw, so the page asks before it pastes many lines.
      await page.getByRole("button", { name: "Paste", exact: true }).click({ timeout: 30_000 });
      say(`pasted ${what.length} bytes`);
    };
    if (process.env["PREKEYS"] !== undefined) {
      await type(page, "abcdef", 120);
      say("six keys typed right before the paste");
    }
    if (firstBytes > 0) {
      await give(`${"f".repeat(firstBytes - 1)}\n\n`);
      await Bun.sleep(1_000);
    }
    await give(paste);
    if (typed !== "") {
      await type(page, typed);
      say(`typed behind it with ${received(file).length} bytes in the terminal`);
    }
    const whole = paste + typed;
    if (ends === "none") await came("all of it", 90_000, () => received(file).length >= whole.length);
    else {
      await ended;
      say(`the line is ${ends} with ${received(file).length} bytes in the terminal`);
      say(`at the cut: ${fault.atCut?.() ?? "unknown"}`);
      fault.onDial?.(() => say("DIAL"));
      if (ends === "cut") {
        await Bun.sleep(away * 1_000);
        fault.back();
        say("the line is back");
      }
      // A silent line is given up only after missed heartbeats, in 45 s at the latest.
      const wait = ends === "cut" ? 30_000 : 75_000;
      await came("all of it or a notice", wait, () => notices.all().length > 0 || received(file) === whole);
    }
    await Bun.sleep(2_000);
    if (process.env["BUILD"] !== undefined) return afterwards(place, notices, whole);
    const { text: raw, note } = await settled(place, notices);
    const text = raw.replace(/^abcdef/, "").replace(/^f+[\r\n]+/, "");
    const numbers = text.match(/\d{8}:/g) ?? [];
    const twice = numbers.length - new Set(numbers).size;
    const inOrder = whole.startsWith(text);
    const wrong = twice > 0 ? `${twice} lines TWICE` : inOrder ? note : "WITH A GAP or out of order";
    return {
      ok: wrong === undefined && (text === whole || notices.all().length > 0),
      arrived: text === whole ? "whole" : `the first ${text.length} of ${whole.length} bytes`,
      notices: notices.words(),
      ...(wrong === undefined ? {} : { note: wrong }),
    };
  };
