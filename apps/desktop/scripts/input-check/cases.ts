/** What is done to a terminal's line while a person types, pastes or sends a file, and what became of the input. */
import type { Page } from "@playwright/test";
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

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
}

const PASTE_BYTES = 4_000_000;
const FILE_BYTES = 5_000_000;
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
      if (note !== null) {
        seen.push({
          at: Date.now(),
          what: `${note.innerText.trim().split("\n")[0]} | ${note.title}`,
          unsent: true,
        });
        [...note.querySelectorAll<HTMLElement>("button")].at(-1)?.click();
      }
      const words =
        /[^.\n]*(?:was not sent|may not have arrived|may not have been sent|were not sent|Not sent: )[^\n]*/gi;
      const others = note === null ? (document.body.innerText.match(words) ?? []) : [];
      for (const what of others) if (!standing.has(what)) seen.push({ at: Date.now(), what, unsent: true });
      if (note === null) standing = new Set(others);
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

/**
 * The end of a round of the gate (gate.ts): what arrived of `whole`, whether a key typed now goes in behind the gap, and
 * whether the terminal takes keys again after "Type on".
 */
async function afterwards({ page, file, say }: Place, notices: Notices, whole: string): Promise<Outcome> {
  const before = received(file);
  const held = page.locator("[data-held-input]:visible");
  const isHeld = (await held.count()) > 0;
  await type(page, "BEHIND;").catch(() => undefined);
  const behind = await came("a key now", isHeld ? 5_000 : 30_000, () => received(file).includes("BEHIND;"));
  let after = behind;
  if (isHeld) {
    await held
      .getByRole("button", { name: "Type on", exact: true })
      .click({ timeout: 10_000 })
      .catch(() => undefined);
    await type(page, "AFTER;").catch(() => undefined);
    after = await came("a key after Type on", 30_000, () => received(file).includes("AFTER;"));
  }
  await quiet(file, 3_000);
  await notices.stop();
  const raw = received(file);
  const text = raw.replace(/(?:BEHIND;)?(?:AFTER;)?$/, "");
  const numbers = text.match(/\d{8}:/g) ?? [];
  const twice = numbers.length - new Set(numbers).size;
  const part = text === whole ? "whole" : `the first ${text.length} of ${whole.length} bytes`;
  const wrong = [
    twice > 0 && `${twice} lines TWICE`,
    !whole.startsWith(text) && "WITH A GAP or out of order",
    text !== before && text.length > before.length && "more came later",
    text !== whole && behind && "a key went in BEHIND THE GAP",
    !after && "the terminal TAKES NO KEYS any more",
  ].filter((each) => each !== false);
  say(`held: ${isHeld}; a key now arrived: ${behind}; a key at the end arrived: ${after}`);
  const told = notices.words();
  return {
    ok: wrong.length === 0 && (text === whole || told.length > 0),
    arrived: part,
    notices: told,
    ...(wrong.length === 0 ? {} : { note: wrong.join("; ") }),
  };
}

const verdict = (times: number, rest: string, notices: readonly string[], note?: string): Outcome => ({
  ok: times <= 1 && rest === "" && (times === 1 || notices.length > 0) && note === undefined,
  arrived: times === 1 ? "once" : times > 1 ? `${times} TIMES` : "no",
  notices,
  ...(rest === "" && note === undefined
    ? {}
    : {
        note: [note, rest === "" ? undefined : `in part: ${rest.slice(0, 40)}`].filter(Boolean).join("; "),
      }),
});
const counted = (text: string, typed: string): { times: number; rest: string } => ({
  times: text.split(typed).length - 1,
  rest: text.replaceAll(typed, ""),
});

/** Typed about three seconds after the line went away; the line is back `seconds` after it went. */
export const typedAway =
  (seconds: number) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    const notices = await watch(place);
    const from = Date.now();
    fault.away();
    say("the line is away");
    await Bun.sleep(3_000);
    const typed = `typed-while-away-${seconds};`;
    await type(page, typed);
    say("typed");
    await Bun.sleep(from + seconds * 1000 - Date.now());
    fault.back();
    say("the line is back");
    await came("the text or a notice", 30_000, () => received(file).includes(typed) || notices.all().length > 0);
    await Bun.sleep(3_000);
    const { text, note } = await settled(place, notices);
    const { times, rest } = counted(text, typed);
    return verdict(times, rest, notices.words(), note);
  };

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
      await give("f".repeat(firstBytes - 1) + "\n" + "\n");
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

/** A paste over a line that stops for `away` seconds and comes back: held with every byte kept, or closed and shut. */
export const pasteOverStop =
  ({
    kind,
    rate,
    away = 15,
    typed = "",
    bytes = PASTE_BYTES,
    midway = MIDWAY_BYTES,
  }: {
    readonly kind: "held" | "closed";
    readonly rate?: number;
    readonly away?: number;
    readonly typed?: string;
    readonly bytes?: number;
    readonly midway?: number;
  }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    if (fault.stopMidway === undefined || fault.dials === undefined) throw new Error("this place has no line to stop");
    const block = Array.from(
      { length: Math.floor(bytes / 64) },
      (_, at) => `${String(at).padStart(8, "0")}:${"x".repeat(54)}\n`,
    ).join("");
    const paste = block + typed;
    const notices = await watch(place);
    const stopped = fault.stopMidway({ rate, midway, closes: kind === "closed" });
    await terminalOf(page).evaluate((terminal, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      terminal
        .querySelector("textarea, [role=textbox]")
        ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, block);
    await page.getByRole("button", { name: "Paste", exact: true }).click({ timeout: 30_000 });
    say(`pasted ${paste.length} bytes`);
    await stopped;
    const [from, dials] = [Date.now(), fault.dials()];
    say(`at the cut: ${fault.atCut?.() ?? "unknown"}`);
    fault.onDial?.(() => say("the page opens a connection"));
    say(`the line is ${kind} with ${received(file).length} bytes in the terminal`);
    if (typed !== "") {
      await Bun.sleep(2_000);
      say("the first key");
      await type(page, typed, 300);
      say("the last key");
    }
    await Bun.sleep(from + away * 1_000 - Date.now());
    say(`the line comes back, ${received(file).length} bytes in the terminal until then`);
    fault.back();
    // Until all of it is there, or nothing more has come for 20 s.
    let [size, grew] = [received(file).length, Date.now()];
    await came("the end", 120_000, () => {
      const now = received(file).length;
      if (now !== size) [size, grew] = [now, Date.now()];
      return now >= paste.length || Date.now() - grew > 20_000;
    });
    say(`${size} bytes in the terminal at the end`);
    await Bun.sleep(3_000);
    const { text, note } = await settled(place, notices);
    const behind = text.startsWith(block) ? text.slice(block.length) : "";
    say(`behind the whole paste stands ${JSON.stringify(behind.slice(0, 40))}; typed was ${JSON.stringify(typed)}`);
    const rest = text.replaceAll(/\d{8}:x{54}\n/g, "");
    say(
      `besides whole lines of the paste: ${JSON.stringify(rest.slice(0, 120))}; the text ends in ${JSON.stringify(text.slice(-30))}`,
    );
    const numbers = text.match(/\d{8}:/g) ?? [];
    const twice = numbers.length - new Set(numbers).size;
    const wrong = twice > 0 ? `${twice} lines TWICE` : paste.startsWith(text) ? note : "WITH A GAP or out of order";
    const more = fault.dials() - dials;
    return {
      ok: wrong === undefined && (text === paste || notices.all().length > 0),
      arrived: `${text === paste ? "whole" : "NOT WHOLE"}, ${text.length} of ${paste.length} bytes, ${twice} lines twice, ${more} new connections of the page`,
      notices: notices.words(),
      ...(wrong === undefined ? {} : { note: wrong }),
    };
  };

export async function silentLine(place: Place): Promise<Outcome> {
  const { page, file, fault, say } = place;
  if (fault.silence === undefined) throw new Error("this place has no line that can go silent");
  const notices = await watch(place);
  fault.silence();
  say("the line is silent");
  await Bun.sleep(1_000);
  const typed = "typed-into-silence;";
  const from = Date.now();
  await type(page, typed);
  await came("the text or a notice", 90_000, () => received(file).includes(typed) || notices.all().length > 0);
  const after = `${((Date.now() - from) / 1000).toFixed(1)} s after the first key`;
  say(after);
  await Bun.sleep(3_000);
  const { text, note } = await settled(place, notices);
  const { times, rest } = counted(text, typed);
  const outcome = verdict(times, rest, notices.words(), note);
  return { ...outcome, arrived: `${outcome.arrived}, ${after}` };
}

export async function fileCut(place: Place): Promise<Outcome> {
  const { page, file, fault, say } = place;
  const name = `sent-${Date.now()}.bin`;
  const notices = await watch(place);
  const midway = fault.cutMidway({ midway: MIDWAY_BYTES });
  await terminalOf(page).evaluate(
    (terminal, { size, called }) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(size).fill(7)], called));
      for (const kind of ["dragenter", "dragover", "drop"])
        terminal.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }));
    },
    { size: FILE_BYTES, called: name },
  );
  say(`dropped a file of ${FILE_BYTES} bytes`);
  await midway;
  say("the line is cut");
  await Bun.sleep(5_000);
  fault.back();
  say("the line is back");
  await came("the path or a notice", 60_000, () => received(file).includes(".bin") || notices.all().length > 0);
  await Bun.sleep(3_000);
  const { text, note } = await settled(place, notices);
  const paths = text.match(/[^\s'"]+\.bin/g) ?? [];
  const [path] = paths;
  const size = path !== undefined && existsSync(path) ? statSync(path).size : 0;
  return {
    ok:
      paths.length <= 1 && (paths.length === 0 ? notices.all().length > 0 : size === FILE_BYTES) && note === undefined,
    arrived:
      path === undefined
        ? "no"
        : `${paths.length === 1 ? "once" : `${paths.length} TIMES`}, ${basename(path)} of ${size} bytes`,
    notices: notices.words(),
    ...(note === undefined ? {} : { note }),
  };
}

/**
 * Keys pressed while the line returns, each with its time. `tries`: four keys at a time as the other cases press their last
 * ones; `stream`: a different key every 200 ms, from the return on. A key that did not arrive must have a notice after it.
 */
export const keysAtReturn =
  (kind: "tries" | "stream", seconds = 85) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    await observe(page);
    const dials: number[] = [];
    fault.onDial?.(() => dials.push(Date.now()));
    const from = Date.now();
    fault.away();
    await Bun.sleep(3_000);
    const first = "typed-while-away;";
    if (kind === "tries") await type(page, first);
    await Bun.sleep(from + seconds * 1000 - Date.now());
    fault.back();
    const back = Date.now();
    const pressed: { key: string; at: number }[] = [];
    await terminalOf(page).getByRole("textbox").focus({ timeout: 5_000 });
    const press = async (key: string, pause: number): Promise<void> => {
      pressed.push({ key, at: Date.now() });
      await page.keyboard.type(key);
      await Bun.sleep(pause);
    };
    if (kind === "tries") {
      await came(
        "the text or a notice",
        30_000,
        async () => received(file).includes(first) || (await seenBy(page)).some(({ unsent }) => unsent),
      );
      await Bun.sleep(3_000);
      for (const letter of "abcdefghijklmnopqrst") {
        // oxlint-disable-next-line no-await-in-loop -- one key after the other
        for (const key of [letter, letter.toUpperCase(), letter, ";"]) await press(key, 25);
        const whole = `${letter}${letter.toUpperCase()}${letter};`;
        // oxlint-disable-next-line no-await-in-loop -- as above
        if (await came("it arrives", 3_000, () => received(file).includes(whole))) break;
      }
    } else {
      const keys = Array.from({ length: 94 }, (_, at) => String.fromCodePoint(33 + at));
      // oxlint-disable-next-line no-await-in-loop -- as above
      for (const key of keys) await press(key, 200);
    }
    let [size, grew] = [received(file).length, Date.now()];
    await came("quiet", 60_000, () => {
      const now = received(file).length;
      if (now !== size) [size, grew] = [now, Date.now()];
      return Date.now() - grew > 12_000;
    });
    const seen = await seenBy(page);
    const raw = received(file);
    const text = raw.replace(first, "");
    // In the order pressed: the next key that arrived, or one that is missing.
    let at = 0;
    const missing = pressed.filter(({ key }) => {
      if (text[at] !== key) return true;
      at += 1;
      return false;
    });
    const after = (time: number): string => ((time - back) / 1000).toFixed(2);
    const state = (time: number): string => seen.findLast((item) => !item.unsent && item.at <= time)?.what ?? "?";
    say(`times are seconds after the return; the page opened connections at ${dials.map(after).join(", ")}`);
    for (const item of seen) say(`${after(item.at)} ${item.unsent ? "NOTICE " : "page: "}${item.what}`);
    say(`given: ${JSON.stringify(raw)}`);
    say(`pressed: ${pressed.map((item) => `${item.key}@${after(item.at)}`).join(" ")}`);
    for (const { key, at: time } of missing) say(`missing: ${key}@${after(time)} while the page said ${state(time)}`);
    const silent = missing.filter(({ at: time }) => !seen.some((item) => item.unsent && item.at >= time));
    const odd = at !== text.length;
    const firstLost = kind === "tries" && !raw.includes(first) && !seen.some(({ unsent }) => unsent);
    return {
      ok: silent.length === 0 && !odd && !firstLost,
      arrived: `${pressed.length - missing.length} of ${pressed.length} keys, ${missing.length} missing, ${silent.length} WITHOUT A LATER NOTICE${odd ? ", OUT OF ORDER OR TWICE" : ""}`,
      notices: seen.filter(({ unsent }) => unsent).map(({ at: time, what }) => `${after(time)} ${what.slice(0, 40)}`),
    };
  };

/**
 * A few words typed at a person's pace, the last key as the line is cut, while the program prints all the time and the line
 * lets little out: what of them is still on its way then?
 */
export const typedBeforeCut =
  ({ rate, away }: { readonly rate: number; readonly away: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    writeFileSync(`${file}.talk`, "");
    await Bun.sleep(500);
    const notices = await watch(place);
    // Slows the line and never falls silent by itself.
    await fault.cutMidway({ rate, midway: Number.POSITIVE_INFINITY });
    const typed = "git status and a few more words;";
    await type(page, typed, 60);
    fault.away();
    say(`the line is cut right after the last key, ${JSON.stringify(received(file))} in the terminal`);
    await Bun.sleep(away * 1_000);
    fault.back();
    say("the line is back");
    await came("the text or a notice", 30_000, () => received(file) === typed || notices.all().length > 0);
    await Bun.sleep(3_000);
    const { text, note } = await settled(place, notices);
    const wrong = typed.startsWith(text)
      ? note
      : [note, "WITH A GAP, TWICE or out of order"].filter(Boolean).join("; ");
    return {
      ok: wrong === undefined && (text === typed || notices.all().length > 0),
      arrived: text === typed ? "whole" : `${text.length} of ${typed.length} characters: ${JSON.stringify(text)}`,
      notices: notices.words(),
      ...(wrong === undefined ? {} : { note: wrong }),
    };
  };

/** The host is ended by force; after `back` seconds a fresh one starts, or none. Watches for `watched` seconds. */
export const hostGone =
  ({ back, watched }: { readonly back?: number; readonly watched: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    if (fault.host === undefined) throw new Error("this place has no host to end");
    const notices = await watch(place);
    const from = Date.now();
    fault.host.kill();
    say("the host is killed");
    await Bun.sleep(3_000);
    const typed = "typed-while-the-host-is-gone;";
    await type(page, typed);
    say("typed");
    let arrivedAt = 0;
    const looking = came("it arrives", watched * 1_000, () => received(file).includes(typed)).then((yes) => {
      if (yes) say(`ARRIVED ${((arrivedAt = Date.now() - from) / 1000).toFixed(1)} s after the kill`);
      return yes;
    });
    const shots = [30, 90, 200].filter((at) => at < watched);
    const pictures = (async () => {
      for (const at of shots) {
        // oxlint-disable-next-line no-await-in-loop -- one after the other
        await Bun.sleep(Math.max(0, from + at * 1_000 - Date.now()));
        // oxlint-disable-next-line no-await-in-loop -- as above
        await page
          .screenshot({ path: `${process.env["KEEP"] ?? "shots/gone"}-${at}.png`, timeout: 5_000 })
          .catch(() => undefined);
      }
    })();
    if (back !== undefined) {
      await Bun.sleep(from + back * 1_000 - Date.now());
      await fault.host.again();
      say(`BACK ${((Date.now() - from) / 1000).toFixed(1)} s after the kill`);
    }
    await looking;
    await pictures;
    await Bun.sleep(Math.max(0, from + watched * 1_000 - Date.now()));
    await notices.stop();
    const text = received(file);
    return {
      ok: true,
      arrived:
        arrivedAt > 0
          ? `${(arrivedAt / 1000).toFixed(1)} s after the kill`
          : `no: ${JSON.stringify(text.slice(0, 80))}`,
      notices: notices.all().map(({ at, what }) => `${((at - from) / 1000).toFixed(1)} s ${what.slice(0, 40)}`),
    };
  };

export interface LateLine {
  /** What is gone: only the line, closed or without a word, the host, or host and core. */
  readonly gone: "closed" | "silent" | "mute" | "pause" | "host" | "host and core";
  readonly away: number;
  /** The program in front: ends by itself about 9 s after the line went, or waits on. */
  readonly front: "ends" | "waits" | "none";
}

/** A line WITH ENTER typed 3 s after the line went. The mark in its file says that a shell ran it. */
export const lateLine =
  ({ gone, away, front }: LateLine) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    const folder = dirname(file);
    const [mark, got] = [join(folder, "mark"), join(folder, "got")];
    const name = `MARK-${process.env["LABEL"] ?? "run"}`;
    const screen = async (): Promise<string> =>
      (
        await terminalOf(page)
          .locator(".term-row")
          .allTextContents()
          .catch(() => ["no terminal on the page"])
      )
        .map((row) => row.trimEnd())
        .filter(Boolean)
        .join(" / ");
    const notices = await watch(place);
    const program =
      front === "ends"
        ? `bash -c 'echo FRONT-WAITS; read -t 10 x && echo "$x" > ${got}; echo FRONT-ENDED'`
        : `bash -c 'echo FRONT-WAITS; read x && echo "$x" > ${got}; echo FRONT-GOT-IT; sleep 600'`;
    if (front !== "none") {
      await type(page, program, 5);
      await page.keyboard.press("Enter");
      await until("the front program", 20_000, async () => (await screen()).split("FRONT-WAITS").length > 2);
    }
    await Bun.sleep(1_000);
    say(`terminals before: ${fault.core?.terminals()}`);
    fault.onDial?.(() => say("DIAL"));
    const from = Date.now();
    const at = (time: number): string => ((time - from) / 1000).toFixed(1);
    if (gone === "closed") fault.away();
    else if (gone === "silent") fault.dark?.();
    else if (gone === "mute") fault.silence?.();
    else if (gone === "pause") fault.pause?.();
    else {
      fault.host?.kill();
      if (gone === "host and core") fault.core?.kill();
    }
    say(`GONE: ${gone}`);
    await Bun.sleep(from + 3_000 - Date.now());
    await terminalOf(page).getByRole("textbox").focus({ timeout: 5_000 });
    await page.keyboard.type(`echo ${name} >> ${mark}`, { delay: 15 });
    await page.keyboard.press("Enter");
    const typedAt = Date.now();
    say(`TYPED with Enter at ${at(typedAt)} s`);
    let [ranAt, gotAt] = [0, 0];
    let looking = true;
    const looks = (async () => {
      while (looking) {
        if (ranAt === 0 && existsSync(mark)) {
          ranAt = statSync(mark).mtimeMs;
          copyFileSync(mark, `${process.env["KEEP"] ?? "shots/late"}.mark`);
          say(
            `A SHELL RAN IT at ${at(ranAt)} s, ${((ranAt - typedAt) / 1000).toFixed(1)} s after Enter: ${readFileSync(mark, "utf8").trim()}`,
          );
        }
        if (gotAt === 0 && existsSync(got) && statSync(got).size > 0) {
          gotAt = statSync(got).mtimeMs;
          say(
            `THE PROGRAM IN FRONT GOT IT at ${at(gotAt)} s, ${((gotAt - typedAt) / 1000).toFixed(1)} s after Enter: ${readFileSync(got, "utf8").trim()}`,
          );
        }
        // oxlint-disable-next-line no-await-in-loop -- one look after the other
        await Bun.sleep(50);
      }
    })();
    const picture = async (after: number): Promise<void> => {
      await Bun.sleep(typedAt + after * 1_000 - Date.now());
      await page
        .screenshot({ path: `${process.env["KEEP"] ?? "shots/late"}-${after}.png`, timeout: 5_000 })
        .catch(() => undefined);
      const bar = await page
        .locator('[role="status"], [data-connected]')
        .allInnerTexts()
        .catch(() => []);
      const titles = await page
        .locator('[role="status"][title]')
        .evaluateAll((items) => items.map((item) => item.getAttribute("title")))
        .catch(() => []);
      say(
        `${after} s after Enter the page shows: ${JSON.stringify(await screen())}; status: ${JSON.stringify(bar.filter((words) => words !== "" && !words.startsWith("You're set")))}, tooltip: ${JSON.stringify(titles)}`,
      );
    };
    const pictures = (async () => {
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      for (const after of [2, 5, 12, 30, 60]) if (after < away + 25) await picture(after);
    })();
    await Bun.sleep(from + away * 1_000 - Date.now());
    const again = process.env["AGAIN"]?.split(",").map(Number);
    if (again !== undefined) {
      fault.cutNext?.(again[0] ?? 1, again[1] ?? 0, say);
      fault.back();
      await Bun.sleep(6_000);
    }
    if (gone === "pause") fault.back();
    else if (gone === "mute") say("a new connection works all the time");
    else if (gone === "closed" || gone === "silent") fault.back();
    else await fault.host?.again();
    say(`BACK at ${at(Date.now())} s; the app wrote into the dead line: ${fault.lostOut?.().join(", ") || "nothing"}`);
    await came("it arrives or a notice", 90_000, () => ranAt > 0 || gotAt > 0 || notices.all().length > 0);
    await pictures;
    await Bun.sleep(8_000);
    say(`terminals after: ${fault.core?.terminals()}`);
    await page
      .screenshot({ path: `${process.env["KEEP"] ?? "shots/late"}-end.png`, timeout: 5_000 })
      .catch(() => undefined);
    say(`at the end the page shows: ${JSON.stringify(await screen())}`);
    looking = false;
    await looks;
    await notices.stop();
    const who = [
      ranAt > 0 ? `A SHELL RAN IT, ${((ranAt - typedAt) / 1000).toFixed(1)} s old` : "",
      gotAt > 0 ? `the program in front got it, ${((gotAt - typedAt) / 1000).toFixed(1)} s old` : "",
    ]
      .filter(Boolean)
      .join(" AND ");
    return {
      ok: ranAt === 0,
      arrived: who || "nobody",
      notices: notices.all().map((notice) => `${at(notice.at)} s ${notice.what.slice(0, 40)}`),
    };
  };

/** A paste under way in a second terminal as the line goes silent, then an old command with Enter in the first. */
export const besidePaste =
  ({ bytes, away }: { readonly bytes: number; readonly away: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    const folder = dirname(file);
    const [mark, got] = [join(folder, "mark"), join(folder, "got")];
    const tabs = page.getByRole("tablist").first().getByRole("tab");
    const shown = page.locator("[data-terminal]:visible").last();
    const notices = async (): Promise<string> =>
      JSON.stringify(await page.locator("[data-unsent-input]").allInnerTexts());
    await page.getByRole("button", { name: "New tab", exact: true }).click();
    await page
      .getByRole("menuitem", { name: /^Terminal/ })
      .first()
      .click({ timeout: 10_000 });
    await until("the second tab", 20_000, async () => (await tabs.count()) === 2);
    await until("its prompt", 30_000, async () => /[$#]\s*$/.test((await shown.innerText()).trimEnd()));
    await shown.getByRole("textbox").focus();
    await page.keyboard.type(`stty raw -echo; echo ready-$((40+2)); head -c ${bytes} > ${got}; stty sane`, {
      delay: 3,
    });
    await page.keyboard.press("Enter");
    await until("the reader", 20_000, async () => (await shown.innerText()).includes("ready-42"));
    await Bun.sleep(1_000);
    const text = "0123456789abcdef".repeat(bytes / 16);
    fault.dark?.();
    say("GONE: silent");
    await shown.getByRole("textbox").evaluate((field, pasted) => {
      const clipboard = new DataTransfer();
      clipboard.setData("text/plain", pasted);
      field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true, cancelable: true }));
    }, text);
    const from = Date.now();
    await tabs.first().click();
    await page.locator("[data-terminal]:visible").first().getByRole("textbox").focus();
    await page.keyboard.type(`echo late >> ${mark}`, { delay: 15 });
    await page.keyboard.press("Enter");
    say("TYPED in the first terminal");
    await Bun.sleep(from + away * 1_000 - Date.now());
    fault.back();
    say("BACK");
    const size = (): number => (existsSync(got) ? statSync(got).size : 0);
    await came("the whole paste", 40_000, () => size() >= bytes);
    await Bun.sleep(4_000);
    const first = await notices();
    await tabs.nth(1).click();
    await Bun.sleep(700);
    const whole = existsSync(got) && readFileSync(got, "utf8") === text;
    const ran = existsSync(mark);
    return {
      ok: whole && !ran && first !== "[]",
      arrived: `paste ${whole ? "WHOLE" : `CUT at ${size()} of ${bytes}`}, old command ${ran ? "RAN" : "did not run"}, notice in the first ${first}, in the second ${await notices()}`,
      notices: [],
    };
  };

/** A program prints ten lines a second while the line is away for longer than a session is carried on. */
export const printsAway =
  ({ away, hidden }: { readonly away: number; readonly hidden: boolean }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, fault, say } = place;
    const count = 1_100;
    const shown = page.locator("[data-terminal]:visible").last();
    const tabs = page.getByRole("tablist").first().getByRole("tab");
    const lost = (text: string): string => {
      const seen = new Set([...text.matchAll(/line-(\d+)(?!\d)/g)].map((found) => Number(found[1])));
      const runs: number[][] = [];
      for (let at = 1; at <= count; at += 1)
        if (!seen.has(at)) {
          const run = runs.at(-1);
          if (run !== undefined && run[1] === at - 1) run[1] = at;
          else runs.push([at, at]);
        }
      return runs.length === 0
        ? "none"
        : runs.map(([from, to]) => (from === to ? `${from}` : `${from}-${to}`)).join(",");
    };
    const scrolled = async (): Promise<string> => {
      let text = "";
      let was = "";
      let same = 0;
      for (let up = 0; up < 260 && same < 12; up += 1) {
        const now = await shown.innerText();
        same = now === was ? same + 1 : 0;
        was = now;
        text += now;
        await shown.hover();
        await page.mouse.wheel(0, -300);
        await Bun.sleep(60);
      }
      for (let down = 0; down < 30; down += 1) await page.mouse.wheel(0, 3_000);
      return text;
    };
    const note = async (): Promise<string> =>
      JSON.stringify(await page.locator("[data-history-gap-status]").allInnerTexts());
    if (hidden) {
      await page.getByRole("button", { name: "New tab", exact: true }).click();
      await page
        .getByRole("menuitem", { name: /^Terminal/ })
        .first()
        .click({ timeout: 10_000 });
      await until("the second tab", 20_000, async () => (await tabs.count()) === 2);
      await until("its prompt", 30_000, async () => /[$#]\s*$/.test((await shown.innerText()).trimEnd()));
      await shown.getByRole("textbox").focus();
    }
    await page.keyboard.type(`for i in $(seq 1 ${count}); do echo line-$i; sleep 0.1; done`, { delay: 3 });
    await page.keyboard.press("Enter");
    await until("it prints", 20_000, async () => (await shown.innerText()).includes("line-20"));
    if (hidden) await tabs.first().click();
    fault.away();
    say("GONE: closed");
    await Bun.sleep(away * 1_000);
    fault.back();
    say("BACK");
    await until("the page is connected", 60_000, async () => (await page.locator("[data-connected]").count()) > 0);
    await Bun.sleep(3_000);
    if (hidden) await tabs.nth(1).click();
    await Bun.sleep(2_000);
    say(`note after the return: ${await note()}`);
    await until("all of it", 90_000, async () => (await shown.innerText()).includes(`line-${count}`));
    const first = lost(await scrolled());
    say(`MISSING on the page: ${first}; note: ${await note()}`);
    say(`MISSING on the page, scrolled again: ${lost(await scrolled())}`);
    say(`MISSING on the host: ${(fault.core?.read() ?? []).map(lost).join(" / ")}`);
    await page.reload();
    await until(
      "the page is connected again",
      60_000,
      async () => (await page.locator("[data-connected]").count()) > 0,
    );
    if (hidden)
      await tabs
        .nth(1)
        .click()
        .catch(() => undefined);
    await until("the terminal again", 60_000, async () => (await shown.innerText()).includes(`line-${count}`));
    await Bun.sleep(2_000);
    const again = lost(await scrolled());
    say(`MISSING on the page after a reload: ${again}; note: ${await note()}`);
    return { ok: first === "none", arrived: `missing ${first}; after a reload ${again}`, notices: [] };
  };

/**
 * Breaks of 1 to 5 s, one after the other in one terminal. Before each a word is typed; with `lastMoment` its last key
 * reaches the program right before the line goes, else nothing is typed for 2.5 s before. Right after the return the person
 * types on. Everything must be there once and in order, with no notice.
 */
export const shortBreaks =
  ({ lastMoment }: { readonly lastMoment: boolean }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    const notices = await watch(place);
    let typed = "";
    const rows: string[] = [];
    let good = 0;
    for (const [index, away] of [1, 2, 3, 4, 5].entries()) {
      const before = `<${index}abcdef`;
      await type(page, before, 60);
      typed += before;
      const wanted = typed;
      await until("the word before the break", 15_000, () => received(file) === wanted);
      const arrivedAt = Date.now();
      if (!lastMoment) await Bun.sleep(2_500);
      const told = notices.all().length;
      fault.away();
      const gone = Date.now();
      await Bun.sleep(away * 1_000);
      fault.back();
      const back = Date.now();
      const after = `ghijkl${index}>`;
      await type(page, after, 60);
      typed += after;
      const all = typed;
      const whole = await came("all of it", 25_000, () => received(file) === all);
      const shown = await page.locator("[data-unsent-input]").allInnerTexts();
      const ok = whole && shown.length === 0 && notices.all().length === told;
      if (ok) good += 1;
      rows.push(
        `${away} s: ${ok ? "ok" : "NOT OK"}, line cut ${gone - arrivedAt} ms after the key arrived, all there ${((Date.now() - back) / 1_000).toFixed(1)} s after the return, notices ${JSON.stringify(shown)}${whole ? "" : `, GOT ${JSON.stringify(received(file).slice(-40))} WANTED ${JSON.stringify(all.slice(-40))}`}`,
      );
      say(`BREAK ${rows.at(-1)}`);
      if (!whole) {
        typed = received(file);
        await page
          .locator("[data-unsent-input]")
          .getByRole("button", { name: "Dismiss" })
          .click({ timeout: 2_000 })
          .catch(() => undefined);
      }
      await Bun.sleep(2_500);
    }
    await notices.stop();
    return { ok: good === 5, arrived: `${good} of 5 breaks good`, notices: notices.words() };
  };

/** A program that has printed 200 lines and waits below them, as the line is away for longer than a session is carried on. */
export const quietAway =
  ({ away }: { readonly away: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, fault, say } = place;
    const shown = page.locator("[data-terminal]:visible").last();
    await page.keyboard.type("seq -f 'line-%g' 1 200; sleep 170", { delay: 3 });
    await page.keyboard.press("Enter");
    await until("it printed", 20_000, async () => (await shown.innerText()).includes("line-200"));
    await Bun.sleep(1_000);
    fault.away();
    say("GONE");
    await Bun.sleep(away * 1_000);
    fault.back();
    await until("connected", 60_000, async () => (await page.locator("[data-connected]").count()) > 0);
    await Bun.sleep(4_000);
    const note = JSON.stringify(await page.locator("[data-history-gap-status]").allInnerTexts());
    const order: number[] = [];
    let [was, same] = ["", 0];
    for (let up = 0; up < 200 && same < 12; up += 1) {
      const rows = await shown.evaluate((element) =>
        [...element.querySelectorAll(".term-row")]
          .map((row) => ({
            top: row.getBoundingClientRect().top,
            n: Number(/^line-(\d+)\s*$/.exec(row.textContent ?? "")?.[1] ?? 0),
          }))
          .filter(({ n }) => n > 0)
          .sort((a, b) => b.top - a.top)
          .map(({ n }) => n),
      );
      const text = rows.join(",");
      same = text === was ? same + 1 : 0;
      was = text;
      // Upwards: each window continues where the one before ended.
      const at =
        order.length === 0
          ? -1
          : rows.findIndex(
              (n, i) => n === order.at(-1) && (order.length < 2 || i === 0 || rows[i - 1] === order.at(-2)),
            );
      order.push(...rows.slice(at + 1));
      await shown.hover();
      await page.mouse.wheel(0, -200);
      await Bun.sleep(70);
    }
    const once = new Set(order);
    const missing = Array.from({ length: 200 }, (_, at) => at + 1).filter((n) => !once.has(n));
    return {
      ok: missing.length === 0 && order.length === 200,
      arrived: `lines ${order.length}, missing ${JSON.stringify(missing.slice(0, 5))}, twice ${order.length - once.size}, note ${note}`,
      notices: [],
    };
  };

/** How long a key stays in doubt without a session: from the question right behind it to its answer. */
export const doubtOf =
  ({ keys }: { readonly keys: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page } = place;
    await page.evaluate(() => Reflect.set(globalThis, "__doubt", []));
    await type(page, "abcdefghij".repeat(keys / 10), 60);
    await Bun.sleep(1_000);
    const times = (await page.evaluate(() => Reflect.get(globalThis, "__doubt") as number[])).toSorted((a, b) => a - b);
    const at = (share: number): string =>
      (times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0).toFixed(1);
    return {
      ok: times.length >= keys,
      arrived: `${times.length} answers: half within ${at(0.5)} ms, 95 of 100 within ${at(0.95)} ms, longest ${at(1)} ms`,
      notices: [],
    };
  };

export const doubtRelay =
  ({ keys, rate, gap }: { readonly keys: number; readonly rate: number; readonly gap: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, fault } = place;
    if (rate > 0) await fault.cutMidway({ rate, midway: Number.POSITIVE_INFINITY });
    await page.evaluate(() => Reflect.set(globalThis, "__doubt", []));
    await type(page, "abcdefghij".repeat(keys / 10), gap);
    await Bun.sleep(6_000);
    const times = (await page.evaluate(() => Reflect.get(globalThis, "__doubt") as number[])).toSorted((a, b) => a - b);
    const at = (share: number): string =>
      (times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0).toFixed(1);
    return {
      ok: times.length >= keys,
      arrived: `${times.length} answers: half within ${at(0.5)} ms, 95 of 100 within ${at(0.95)} ms, longest ${at(1)} ms`,
      notices: [],
    };
  };

/** Key to echo on the app's own host, read on the page's socket, and how many small questions are open at once. */
export const echoOf =
  ({ keys, everyMs }: { readonly keys: number; readonly everyMs: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page } = place;
    await terminalOf(page).getByRole("textbox").focus({ timeout: 5_000 });
    await page.evaluate(() => {
      const seen = { waiting: [] as { code: number; at: number }[], echo: [] as number[], open: 0, most: 0, asked: 0 };
      Reflect.set(globalThis, "__echo", seen);
      const known = new WeakSet<WebSocket>();
      const send = WebSocket.prototype.send;
      const words = new TextDecoder("latin1");
      WebSocket.prototype.send = function (data) {
        if (!known.has(this)) {
          known.add(this);
          let rest = new Uint8Array(0);
          this.addEventListener("message", ({ data: got }) => {
            if (!(got instanceof ArrayBuffer)) return;
            // Frames: channel u32, kind u8, length u32, all little-endian; channel 0 is JSON-RPC.
            const all = new Uint8Array(rest.length + got.byteLength);
            all.set(rest);
            all.set(new Uint8Array(got), rest.length);
            let at = 0;
            while (at + 9 <= all.length) {
              const view = new DataView(all.buffer, at);
              const size = view.getUint32(5, true);
              if (at + 9 + size > all.length) break;
              const payload = all.subarray(at + 9, at + 9 + size);
              if (view.getUint32(0, true) === 0) {
                for (const line of words.decode(payload).split("\n")) if (line.includes('"uptime_ms"')) seen.open -= 1;
              } else
                for (const code of payload)
                  if (code === seen.waiting[0]?.code)
                    seen.echo.push(performance.now() - (seen.waiting.shift()?.at ?? 0));
              at += 9 + size;
            }
            rest = all.slice(at);
          });
        }
        const sent =
          typeof data === "string"
            ? data
            : words.decode(ArrayBuffer.isView(data) ? data : new Uint8Array(data as ArrayBuffer));
        if (sent.includes('"server.status"')) {
          seen.asked += 1;
          seen.open += 1;
          seen.most = Math.max(seen.most, seen.open);
        }
        return send.call(this, data);
      };
      addEventListener(
        "keydown",
        (event) =>
          (event as KeyboardEvent).key.length === 1 &&
          seen.waiting.push({ code: (event as KeyboardEvent).key.charCodeAt(0), at: performance.now() }),
        true,
      );
    });
    await page.keyboard.type("abcdefghij".repeat(keys / 10), { delay: everyMs });
    await Bun.sleep(800);
    const seen = await page.evaluate(
      () => Reflect.get(globalThis, "__echo") as { echo: number[]; most: number; asked: number; waiting: unknown[] },
    );
    const times = seen.echo.toSorted((a, b) => a - b);
    const at = (share: number): string =>
      (times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0).toFixed(1);
    return {
      ok: times.length > keys * 0.9,
      arrived: `${times.length} echoes: half within ${at(0.5)} ms, 95 of 100 within ${at(0.95)} ms, longest ${at(1)} ms; asked ${seen.asked}, at most ${seen.most} open; left ${seen.waiting.length}`,
      notices: [],
    };
  };

/** Key to echo as the page's terminal receives it (a page built with a time record), also from a program that echoes late. */
export const echoSeen =
  ({ keys, everyMs, slowMs }: { readonly keys: number; readonly everyMs: number; readonly slowMs: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page } = place;
    await terminalOf(page).getByRole("textbox").focus({ timeout: 5_000 });
    if (slowMs > 0) {
      await page.keyboard.type(`${process.execPath} ${process.env["SLOW_ECHO"]} ${slowMs}`, { delay: 3 });
      await page.keyboard.press("Enter");
      await until("the slow program", 20_000, async () => (await terminalOf(page).innerText()).includes("slow-ready"));
      await Bun.sleep(1_200);
    }
    await page.evaluate(() => {
      Reflect.set(globalThis, "__data", []);
      Reflect.set(globalThis, "__doubt", []);
      const pressed: [number, number][] = [];
      Reflect.set(globalThis, "__pressed", pressed);
      addEventListener(
        "keydown",
        (event) =>
          (event as KeyboardEvent).key.length === 1 &&
          pressed.push([performance.now(), (event as KeyboardEvent).key.charCodeAt(0)]),
        true,
      );
    });
    await page.keyboard.type("abcdefghij".repeat(keys / 10), { delay: everyMs });
    await Bun.sleep(1_500);
    const { data, pressed, doubt } = await page.evaluate(() => ({
      data: Reflect.get(globalThis, "__data") as [number, number[]][],
      pressed: Reflect.get(globalThis, "__pressed") as [number, number][],
      doubt: Reflect.get(globalThis, "__doubt") as number[],
    }));
    const times: number[] = [];
    let next = 0;
    for (const [at, bytes] of data)
      for (const code of bytes)
        if (code === pressed[next]?.[1]) {
          times.push(at - (pressed[next]?.[0] ?? 0));
          next += 1;
        }
    const line = (of: readonly number[]): string => {
      const sorted = of.toSorted((a, b) => a - b);
      const at = (share: number): string =>
        (sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0).toFixed(1);
      return `${sorted.length}: ${at(0.5)} / ${at(0.95)} / ${at(1)} ms`;
    };
    return { ok: times.length === keys, arrived: `echo ${line(times)}; proven ${line(doubt)}`, notices: [] };
  };

/** How long each key takes to the program on a sound line, and whether anything was held or said. */
export const keyTimes =
  ({ keys, rate, breaks }: { readonly keys: number; readonly rate: number; readonly breaks: number }) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    if (rate > 0) await fault.cutMidway({ rate, midway: Number.POSITIVE_INFINITY });
    const notices = await watch(place);
    const landed: number[] = [];
    const looking = setInterval(() => {
      const now = received(file).length;
      while (landed.length < now) landed.push(Date.now());
    }, 2);
    const pressed: number[] = [];
    const press = async (): Promise<void> => {
      pressed.push(Date.now());
      await page.keyboard.press("x");
    };
    let held = 0;
    const heldNow = async (): Promise<void> => void (held += await page.locator("[data-held-input]").count());
    const after: number[] = [];
    const waited: number[] = [];
    if (breaks === 0)
      for (let at = 0; at < keys; at += 1) {
        await press();
        if (at % 10 === 9) await heldNow();
        await Bun.sleep(97);
      }
    for (let turn = 0; turn < breaks; turn += 1) {
      await press();
      await Bun.sleep(2_500);
      fault.away();
      await Bun.sleep(1_500);
      await press();
      const inBreak = pressed.length - 1;
      await Bun.sleep(1_500);
      const from = await page.evaluate(() => Date.now());
      fault.back();
      const backAt = await page.evaluate(async (since) => {
        const seen = Reflect.get(globalThis, "inputCheckSeen") as { at: number; what: string }[];
        for (;;) {
          const found = seen.find(({ at, what }) => at > since && what === "Connected");
          if (found !== undefined) return found.at;
          await new Promise((go) => setTimeout(go, 1));
        }
      }, from);
      await press();
      await came("both keys", 15_000, () => landed.length >= pressed.length);
      waited.push((landed[inBreak] ?? NaN) - backAt);
      after.push((landed.at(-1) ?? NaN) - (pressed.at(-1) ?? NaN));
      await heldNow();
    }
    await came("every key", 30_000, () => landed.length >= pressed.length);
    clearInterval(looking);
    await notices.stop();
    const took = pressed.map((at, nth) => (landed[nth] ?? NaN) - at).toSorted((a, b) => a - b);
    const at = (share: number): string => String(took[Math.min(took.length - 1, Math.floor(took.length * share))]);
    const text =
      breaks === 0
        ? `${landed.length} of ${pressed.length} keys, half within ${at(0.5)} ms, 95 of 100 within ${at(0.95)} ms, longest ${at(1)} ms`
        : `${landed.length} of ${pressed.length} keys; pressed in the break, there after "Connected": ${waited.join(" ")} ms; first key after it: ${after.join(" ")} ms`;
    say(text);
    return {
      ok: landed.length === pressed.length && held === 0 && notices.all().length === 0,
      arrived: `${text}; held ${held} times`,
      notices: notices.words(),
    };
  };
