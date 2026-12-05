import type { CDPSession, Locator, Page } from "@playwright/test";
import { glyphLatencies, startKeyProbe, stopKeyProbe } from "./key-probe.ts";
import type { TypedKeys } from "./measure.ts";

/** A brisk typist's gap between keys, in ms: slower than one 60 Hz frame, so each key's latency is its own. */
export const CADENCE_MS = 80;
export const LATIN = "echo the quick brown fox 0123";

/**
 * "한글 입력 지연" on a two-set (dubeolsik) keyboard: per syllable, the preedit after each jamo, then the syllable it
 * commits. A space commits nothing and is typed as itself.
 */
export const HANGUL: readonly (readonly string[] | " ")[] = [
  ["ㅎ", "하", "한"],
  ["ㄱ", "그", "글"],
  " ",
  ["ㅇ", "이", "입"],
  ["ㄹ", "려", "력"],
  " ",
  ["ㅈ", "지"],
  ["ㅇ", "여", "연"],
];

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Types `text` at CADENCE_MS through real key events and returns each key's latency to its painted glyph and echo. */
export async function typeKeys(page: Page, terminal: Locator, text: string): Promise<TypedKeys> {
  await startKeyProbe(terminal, "keydown");
  await page.keyboard.type(text, { delay: CADENCE_MS });
  const timings = await stopKeyProbe(terminal);
  return { keyMs: glyphLatencies(timings), echoMs: glyphLatencies(timings, "echo") };
}

/**
 * Holds `key` down for `repeats` auto-repeats `intervalMs` apart, as a held key does (Playwright marks every keydown
 * after the first as a repeat), and returns each repeat's latency to its painted glyph.
 */
export async function holdKey(page: Page, terminal: Locator, key: string, repeats = 40, intervalMs = 33) {
  await startKeyProbe(terminal, "keydown");
  for (let at = 0; at < repeats; at++) {
    // oxlint-disable-next-line no-await-in-loop -- auto-repeat is a sequence: each repeat after the one before it
    await page.keyboard.down(key);
    // oxlint-disable-next-line no-await-in-loop -- the repeat rate is the workload, not a wait for state
    await pause(intervalMs);
  }
  await page.keyboard.up(key);
  const timings = await stopKeyProbe(terminal);
  return { keyMs: glyphLatencies(timings), echoMs: glyphLatencies(timings, "echo") };
}

/**
 * Types HANGUL and returns each committed syllable's latency to its painted glyph. On Chromium each jamo goes through
 * the real IME path (Input.imeSetComposition, then Input.insertText commits); elsewhere each syllable is committed with
 * an insertText input, which is what the terminal receives when an IME commits.
 */
export async function typeHangul(page: Page, terminal: Locator, cdp: CDPSession | null): Promise<TypedKeys> {
  await startKeyProbe(terminal, "insertText");
  for (const step of HANGUL) {
    const syllable = step === " " ? " " : (step.at(-1) ?? "");
    if (cdp !== null && step !== " ") {
      for (const preedit of step) {
        // oxlint-disable-next-line no-await-in-loop -- jamo arrive one after another, as a person types them
        await cdp.send("Input.imeSetComposition", {
          text: preedit,
          selectionStart: preedit.length,
          selectionEnd: preedit.length,
        });
        // oxlint-disable-next-line no-await-in-loop -- the typing cadence is the workload being measured
        await pause(CADENCE_MS);
      }
    }
    // oxlint-disable-next-line no-await-in-loop -- one commit per syllable, in order
    await (cdp === null ? page.keyboard.insertText(syllable) : cdp.send("Input.insertText", { text: syllable }));
    // oxlint-disable-next-line no-await-in-loop -- the typing cadence is the workload being measured
    await pause(CADENCE_MS);
  }
  const timings = await stopKeyProbe(terminal);
  return { keyMs: glyphLatencies(timings), echoMs: glyphLatencies(timings, "echo") };
}

/**
 * Composes HANGUL through Chromium's IME path and returns, per composition update, the time from its
 * compositionupdate to the painted frame whose preedit shows that text (B4). The composition is cancelled at the end,
 * so nothing reaches the shell.
 */
export async function preeditLatencies(terminal: Locator, cdp: CDPSession): Promise<TypedKeys> {
  await terminal.evaluate((root) => {
    const updates: { data: string; t0: number; painted: number | null }[] = [];
    const onUpdate = (event: Event): void => {
      if (event instanceof CompositionEvent) updates.push({ data: event.data, t0: event.timeStamp, painted: null });
    };
    root.addEventListener("compositionupdate", onUpdate, true);
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:-10px;top:-10px;height:1px;pointer-events:none";
    document.body.appendChild(probe);
    let on = true;
    const observer = new ResizeObserver(() => {
      if (!on) return;
      const shown = root.querySelector(".term-preedit")?.textContent ?? "";
      // The same text comes up twice in HANGUL (each syllable starts with its own jamo, and two start with the same
      // one), so a frame is matched to the latest update that is still waiting for it, by sequence, never the first.
      let at = -1;
      for (let index = updates.length - 1; index >= 0; index--) {
        if (updates[index]?.painted === null && updates[index]?.data === shown) {
          at = index;
          break;
        }
      }
      const update = updates[at];
      if (update === undefined) return;
      update.painted = -1;
      const channel = new MessageChannel();
      channel.port1.addEventListener("message", () => (update.painted = performance.now()), { once: true });
      channel.port1.start();
      channel.port2.postMessage(null);
    });
    observer.observe(probe);
    let frame = 0;
    const tick = (): void => {
      probe.style.width = `${1 + (++frame % 2)}px`;
      if (on) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    Reflect.set(window, "__preeditLastPainted", () => (updates.at(-1)?.painted ?? 0) > 0);
    Reflect.set(window, "__preeditProbe", () => {
      on = false;
      observer.disconnect();
      probe.remove();
      root.removeEventListener("compositionupdate", onUpdate, true);
      return updates;
    });
  });
  const page = terminal.page();
  for (const step of HANGUL) {
    if (step === " ") continue;
    for (const preedit of step) {
      // oxlint-disable-next-line no-await-in-loop -- jamo arrive one after another
      await cdp.send("Input.imeSetComposition", {
        text: preedit,
        selectionStart: preedit.length,
        selectionEnd: preedit.length,
      });
      // The next jamo goes in once this one's preedit is on screen, not after a fixed pause: each update is timed alone.
      // oxlint-disable-next-line no-await-in-loop -- one update at a time
      await page.waitForFunction(() => (Reflect.get(window, "__preeditLastPainted") as () => boolean)(), undefined, {
        timeout: 10_000,
      });
    }
  }
  await cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 });
  const updates = await terminal.evaluate(() =>
    (Reflect.get(window, "__preeditProbe") as () => { data: string; t0: number; painted: number | null }[])(),
  );
  const shown = updates.filter((update) => update.data !== "");
  const lost = shown.filter((update) => update.painted === null || update.painted < 0);
  if (lost.length > 0) throw new Error(`${lost.length} preedit updates were never painted: ${JSON.stringify(lost)}`);
  return { keyMs: shown.map((update) => (update.painted ?? 0) - update.t0) };
}

/** A 10 KB paste: 128 shell comment lines of 80 bytes, the last one ending in a marker the terminal prints. */
export const PASTE = Array.from(
  { length: 128 },
  (_, line) => `# paste line ${String(line).padStart(3, "0")} ${"x".repeat(60)}`,
).join("\n");
const PASTE_END = "PASTE-END";

/**
 * Pastes PASTE plus a final `echo PASTE-END` into the terminal's field as a clipboard paste. Several lines without
 * bracketed paste open the "Paste N lines?" dialog (clipboard-paste-protection), so the scenario presses its Paste
 * button as a person does and returns the time from that click to the painted frame showing the marker the shell printed.
 */
export async function pasteBlock(page: Page, terminal: Locator): Promise<TypedKeys> {
  const root = terminal;
  await root.evaluate((element, end) => {
    const done = new Promise<number>((resolve, reject) => {
      let t0: number | null = null;
      const onClick = (event: Event): void => {
        if (
          event.target instanceof Element &&
          event.target.closest("[role='dialog'] button")?.textContent?.trim() === "Paste"
        )
          t0 = event.timeStamp;
      };
      window.addEventListener("click", onClick, true);
      const deadline = performance.now() + 60_000;
      const look = (): void => {
        // The echoed command line holds the marker once; the printed output is its second appearance.
        if (t0 !== null && (element.textContent ?? "").split(end).length - 1 >= 2) {
          window.removeEventListener("click", onClick, true);
          const start = t0;
          const channel = new MessageChannel();
          channel.port1.addEventListener("message", () => resolve(performance.now() - start), { once: true });
          channel.port1.start();
          channel.port2.postMessage(null);
        } else if (performance.now() > deadline) {
          window.removeEventListener("click", onClick, true);
          reject(new Error(`the terminal never printed ${end}`));
        }
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    Reflect.set(window, "__pasteDone", done);
  }, PASTE_END);
  await terminal.getByRole("textbox").evaluate((field, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    field.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, `${PASTE}\necho ${PASTE_END}\n`);
  await page.getByRole("dialog").getByRole("button", { name: "Paste", exact: true }).click();
  const elapsed = await page.evaluate(() => Reflect.get(window, "__pasteDone") as Promise<number>);
  return { keyMs: [elapsed] };
}
