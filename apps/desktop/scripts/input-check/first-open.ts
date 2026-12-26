import { came, type Outcome, type Place, received, terminalOf, type, until, watch } from "./cases.ts";

const AWAY_MS = 15_000;
/** 2 Mbit/s, in bytes. */
const RATE = 250_000;
const BYTES = 4_000_000;
const MIDWAY = 400_000;
const TYPED = "qwertyui";

export interface FirstOpen {
  /** Paired on the page that is still open, or the same machine after a reload. */
  readonly session: "paired" | "saved";
  readonly line: "silent" | "closed";
  readonly network: boolean;
  readonly hostAnew: boolean;
}

/** A large paste over a line that stops for 15 s, with eight keys typed meanwhile (#5235's comparison of 24 December). */
export const firstOpen =
  ({ session, line, network, hostAnew }: FirstOpen) =>
  async (place: Place): Promise<Outcome> => {
    const { page, file, fault, say } = place;
    if (fault.stopMidway === undefined || fault.dials === undefined) throw new Error("this place has no line to stop");
    const connected = () =>
      until("the page is connected", 60_000, async () => (await page.locator("[data-connected]").count()) > 0);
    const before = fault.dials();
    if (session === "saved") {
      await page.reload();
      await connected();
      await until("the terminal again", 60_000, async () => (await terminalOf(page).count()) > 0);
      await Bun.sleep(2_000);
    }
    say(`connections for this session: ${fault.dials() - (session === "saved" ? before : 0)}`);
    await terminalOf(page).getByRole("textbox").focus();
    const block = Array.from(
      { length: Math.floor(BYTES / 64) },
      (_, at) => `${String(at).padStart(8, "0")}:${"x".repeat(54)}\n`,
    ).join("");
    const paste = block + TYPED;
    const notices = await watch(place);
    const stopped = fault.stopMidway({ rate: RATE, midway: MIDWAY, closes: line === "closed" });
    await terminalOf(page).evaluate((terminal, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      terminal
        .querySelector("textarea, [role=textbox]")
        ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, block);
    await page.getByRole("button", { name: "Paste", exact: true }).click({ timeout: 30_000 });
    await stopped;
    const [from, dials] = [Date.now(), fault.dials()];
    if (hostAnew) fault.host?.kill();
    await Bun.sleep(2_000);
    await type(page, TYPED, 300);
    if (hostAnew) await fault.host?.again();
    await Bun.sleep(Math.max(0, from + AWAY_MS - Date.now()));
    fault.back();
    if (network) await page.evaluate(() => window.dispatchEvent(new Event("online")));
    say("the line is back");
    let [size, grew] = [received(file).length, Date.now()];
    await came("the end", 120_000, () => {
      const now = received(file).length;
      if (now !== size) [size, grew] = [now, Date.now()];
      return now >= paste.length || Date.now() - grew > 25_000;
    });
    await Bun.sleep(3_000);
    const text = received(file);
    const numbers = text.match(/\d{8}:/g) ?? [];
    const twice = numbers.length - new Set(numbers).size;
    const wrong =
      twice > 0 ? `${twice} lines TWICE` : paste.startsWith(text) ? undefined : "WITH A GAP or out of order";
    return {
      ok: wrong === undefined && (text === paste || notices.all().length > 0),
      arrived: `${text === paste ? "whole" : "NOT WHOLE"}, ${text.length} of ${paste.length} bytes, ${fault.dials() - dials} connections after the break`,
      notices: notices.words(),
      ...(wrong === undefined ? {} : { note: wrong }),
    };
  };

const LINES = [
  ["silent, then goes on", { line: "silent", network: false, hostAnew: false }],
  ["silent, network change", { line: "silent", network: true, hostAnew: false }],
  ["shut", { line: "closed", network: false, hostAnew: false }],
  ["shut, network change", { line: "closed", network: true, hostAnew: false }],
  ["shut, network change, host anew", { line: "closed", network: true, hostAnew: true }],
] as const;
export const FIRST_OPEN: Readonly<Record<string, (place: Place) => Promise<Outcome>>> = Object.fromEntries(
  (["paired", "saved"] as const).flatMap((session) =>
    LINES.map(([name, how]) => [`${session} session, ${name}.`, firstOpen({ session, ...how })] as const),
  ),
);

/** The page as a person opens it: loaded anew, connected with its first dial, then a paste over a sound line. */
export async function livePage({ page, file, fault, say }: Place): Promise<Outcome> {
  const before = fault.dials?.() ?? 0;
  const from = Date.now();
  await page.reload();
  await until("the page is connected", 60_000, async () => (await page.locator("[data-connected]").count()) > 0);
  const connectedMs = Date.now() - from;
  await until("the terminal again", 60_000, async () => (await terminalOf(page).count()) > 0);
  await Bun.sleep(1_500);
  const dials = (fault.dials?.() ?? 0) - before;
  await terminalOf(page).getByRole("textbox").focus();
  const block = Array.from({ length: 937 }, (_, at) => `${String(at).padStart(8, "0")}:${"x".repeat(54)}\n`).join("");
  const paste = block + TYPED;
  await terminalOf(page).evaluate((terminal, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    terminal
      .querySelector("textarea, [role=textbox]")
      ?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, block);
  await page.getByRole("button", { name: "Paste", exact: true }).click({ timeout: 30_000 });
  await type(page, TYPED, 100);
  await came("all of it", 60_000, () => received(file).length >= paste.length);
  await Bun.sleep(2_000);
  const text = received(file);
  const notices = await page.locator("[data-held-input]").allInnerTexts();
  say(`connected after ${connectedMs} ms with ${dials} connections`);
  return {
    ok: text === paste && notices.length === 0,
    arrived: `${text === paste ? "whole" : "NOT WHOLE"}: ${text.length} of ${paste.length} bytes, connected after ${connectedMs} ms, ${dials} connections opened`,
    notices,
  };
}
