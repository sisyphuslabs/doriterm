/** What is done to a terminal's line while a person types, pastes or sends a file, and what became of the input. */
import type { Page } from "@playwright/test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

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
const came = (what: string, ms: number, holds: () => boolean | Promise<boolean>): Promise<boolean> =>
  until(what, ms, holds).then(
    () => true,
    () => false,
  );

/** The terminal's line ends are its own (a carriage return for Enter); a paste is compared by its text. */
const received = (file: string): string =>
  existsSync(file) ? readFileSync(file, "latin1").replaceAll(/\r\n?/g, "\n") : "";
export const terminalOf = (page: Page) => page.locator("[data-terminal]:visible").first();

async function type(page: Page, text: string, delay = 25): Promise<void> {
  await terminalOf(page).getByRole("textbox").focus({ timeout: 5_000 });
  await page.keyboard.type(text, { delay });
}

export interface Seen {
  readonly at: number;
  readonly what: string;
  readonly unsent: boolean;
}

/**
 * Writes down, in the page, every change of its connection item and every notice about input. The page's own notice is
 * dismissed at once, so that a second one with the same words shows again; words elsewhere count once while they stand.
 */
export const observe = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen: { at: number; what: string; unsent: boolean }[] = [];
    Reflect.set(globalThis, "inputCheckSeen", seen);
    let last = "";
    let standing = new Set<string>();
    let held = false;
    setInterval(() => {
      // The terminal's own notice (#5287) stands until the person answers it: seen once, and when it is gone.
      const hold = document.querySelector<HTMLElement>("[data-held-input]");
      if ((hold !== null) !== held) {
        held = hold !== null;
        if (hold === null) seen.push({ at: Date.now(), what: "the terminal takes input again", unsent: false });
        else seen.push({ at: Date.now(), what: hold.innerText.trim().split("\n")[0] ?? "", unsent: true });
      }
      const note = document.querySelector<HTMLElement>("[data-unsent-input]");
      if (note !== null) {
        seen.push({
          at: Date.now(),
          what: `${note.innerText.trim().split("\n")[0]} | ${note.title}`,
          unsent: true,
        });
        [...note.querySelectorAll<HTMLElement>("button")].at(-1)?.click();
      }
      const words = /[^.\n]*(?:was not sent|may not have arrived|may not have been sent|were not sent)[^\n]*/gi;
      const others = note === null && hold === null ? (document.body.innerText.match(words) ?? []) : [];
      for (const what of others) if (!standing.has(what)) seen.push({ at: Date.now(), what, unsent: true });
      if (note === null) standing = new Set(others);
      const waiting = [...document.querySelectorAll<HTMLElement>('[role="status"]')]
        .map((item) => item.innerText.trim())
        .find((text) => /^(?:Reconnecting|Offline|Connecting)/.test(text));
      const now = waiting ?? (document.querySelector("[data-connected]") === null ? "says nothing" : "Connected");
      if (now !== last) seen.push({ at: Date.now(), what: (last = now), unsent: false });
    }, 50);
  });
export const seenBy = (page: Page): Promise<Seen[]> =>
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
async function watch({ page, say }: Place): Promise<Notices> {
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

const holds = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.querySelector("[data-held-input]") !== null).catch(() => false);
/** Whether the terminal took no input at `time`, by the notice that stood there. */
const heldAt = (seen: readonly Seen[], time: number): boolean => {
  const last = seen.findLast(
    ({ at, what, unsent }) =>
      at <= time &&
      (what === "the terminal takes input again" || (unsent && /^(?:Not sent:|Typed input may)/.test(what))),
  );
  return last?.unsent === true;
};
/** What a person does once the notice stands: a word typed into it goes nowhere, then "Type on" is pressed. */
async function typeOn({ page, file, say }: Pick<Place, "page" | "file" | "say">): Promise<string> {
  if (!(await holds(page))) return "";
  await type(page, "HELD;").catch(() => undefined);
  await Bun.sleep(2_000);
  const went = received(file).includes("HELD;");
  await page.getByRole("button", { name: "Type on", exact: true }).click({ timeout: 10_000 });
  say(`the notice stood; a word typed into it ${went ? "WENT OUT" : "did not go out"}; Type on pressed`);
  return went ? "A WORD TYPED INTO THE HOLD WENT OUT" : "";
}

/** When `word` first stood in the terminal. */
function arrival(file: string, word: string): () => Promise<number | undefined> {
  let at: number | undefined;
  let on = true;
  const following = (async () => {
    // oxlint-disable-next-line no-unmodified-loop-condition -- the caller ends it
    while (on && at === undefined) {
      if (received(file).includes(word)) at = Date.now();
      // oxlint-disable-next-line no-await-in-loop -- one look after the other
      else await Bun.sleep(100);
    }
  })();
  return async () => {
    on = false;
    await following;
    return at;
  };
}
/** A typed key arrives within 10 s of being pressed, or not at all (#5286); a second more for this check's own looks. */
const LATE_MS = 11_000;
const lateness = (typedAt: number, arrivedAt: number | undefined): string =>
  arrivedAt === undefined || arrivedAt - typedAt <= LATE_MS
    ? ""
    : `ARRIVED ${((arrivedAt - typedAt) / 1000).toFixed(0)} s AFTER IT WAS TYPED`;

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
  let went = await typeOn({ page, file, say });
  const again = await came("a later key", 60_000, async () => {
    went ||= await typeOn({ page, file, say });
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
    went,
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

const verdict = (times: number, rest: string, notices: readonly string[], said?: string): Outcome => {
  const told = times > 0 && notices.some((notice) => notice.startsWith("Not sent: your last typing"));
  const note = [said, told ? "ARRIVED THOUGH TOLD AS NOT SENT" : ""].filter(Boolean).join("; ") || undefined;
  return outcomeOf(times, rest, notices, note);
};
const outcomeOf = (times: number, rest: string, notices: readonly string[], note: string | undefined): Outcome => ({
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
    const typedAt = Date.now();
    const arrivedAt = arrival(file, typed);
    await type(page, typed);
    say("typed");
    await Bun.sleep(from + seconds * 1000 - Date.now());
    fault.back();
    say("the line is back");
    await came("the text or a notice", 30_000, () => received(file).includes(typed) || notices.all().length > 0);
    await Bun.sleep(3_000);
    const { text, note } = await settled(place, notices);
    const { times, rest } = counted(text, typed);
    const late = lateness(typedAt, await arrivedAt());
    return verdict(times, rest, notices.words(), [note, late].filter(Boolean).join("; ") || undefined);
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
    if (talks) {
      writeFileSync(`${file}.talk`, "");
      await Bun.sleep(500);
    }
    const notices = await watch(place);
    const ended =
      landed !== undefined && fault.cutLanded !== undefined
        ? fault.cutLanded({ rate, landed: () => received(file).length >= landed })
        : fault.cutMidway({
            rate,
            midway: ends === "none" ? Number.POSITIVE_INFINITY : midway,
            closes: ends === "cut",
          });
    await terminalOf(page).evaluate((terminal, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      terminal
        .querySelector("textarea, [role=textbox]")
        ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, paste);
    // The program reads raw, so the page asks before it pastes many lines.
    await page.getByRole("button", { name: "Paste", exact: true }).click({ timeout: 30_000 });
    say(`pasted ${paste.length} bytes`);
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
    const { text, note } = await settled(place, notices);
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
    const untold = typed !== "" && away >= 20 && notices.all().length === 0 ? "LATE WITHOUT A WORD" : undefined;
    const wrong =
      twice > 0 ? `${twice} lines TWICE` : paste.startsWith(text) ? (note ?? untold) : "WITH A GAP or out of order";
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
  const arrivedAt = arrival(file, typed);
  await type(page, typed);
  await came("the text or a notice", 90_000, () => received(file).includes(typed) || notices.all().length > 0);
  const after = `${((Date.now() - from) / 1000).toFixed(1)} s after the first key`;
  say(after);
  await Bun.sleep(3_000);
  const { text, note } = await settled(place, notices);
  const { times, rest } = counted(text, typed);
  const late = lateness(from, await arrivedAt());
  const outcome = verdict(times, rest, notices.words(), [note, late].filter(Boolean).join("; ") || undefined);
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
    let went = "";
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
      went = await typeOn({ page, file, say });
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
    const text = raw.replace(first, "").replace("HELD;", "");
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
    const silent = missing.filter(
      ({ at: time }) => !heldAt(seen, time) && !seen.some((item) => item.unsent && item.at >= time),
    );
    const firstLate = kind === "tries" && raw.includes(first);
    const odd = at !== text.length;
    const firstLost = kind === "tries" && !raw.includes(first) && !seen.some(({ unsent }) => unsent);
    return {
      ok: silent.length === 0 && !odd && !firstLost && !firstLate && went === "",
      arrived: `${pressed.length - missing.length} of ${pressed.length} keys, ${missing.length} missing, ${silent.length} WITHOUT A LATER NOTICE${odd ? ", OUT OF ORDER OR TWICE" : ""}${firstLate ? `, THE WORD FROM THE BREAK ARRIVED AFTER ${seconds} s` : ""}${went === "" ? "" : `, ${went}`}`,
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
