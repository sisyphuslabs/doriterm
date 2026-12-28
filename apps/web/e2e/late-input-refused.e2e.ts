import type { Page } from "@playwright/test";
import {
  encodeFrame,
  FrameKind,
  HEADER_BYTES,
  HOST_CLOCK_DOC,
  INPUT_MARK_KIND,
  LATE_INPUT_REASON,
  readInputMark,
} from "@doriface/protocol";
import { endAgent } from "./agents.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { type HcSocket, routeHcSocket } from "./hc-socket.ts";

// The page's side of late input (contract v1.15, #5286), on this computer's own host: a line without a session, which
// survives the computer's sleep.
test.use({ serviceWorkers: "block" });

const opened: string[] = [];
test.afterEach(() => {
  for (const address of opened.splice(0)) endAgent("host", address);
});

const HOUR_MS = 3_600_000;
const channelOf = (frame: Buffer): number => frame.readUInt32LE(0);
const isInput = (frame: Buffer, text: string): boolean =>
  channelOf(frame) !== 0 && frame[4] === FrameKind.Data && frame.subarray(HEADER_BYTES).toString() === text;
/** The page's input `text` among the frames it sent, and the time in the mark right before it. */
const sentKeys = (link: HcSocket, text: string): (number | undefined)[] =>
  link.sentFrames().flatMap((frame, at, all) => {
    if (!isInput(frame, text)) return [];
    const before = all[at - 1];
    return [before?.[4] === INPUT_MARK_KIND ? readInputMark(before.subarray(HEADER_BYTES))?.at : undefined];
  });

/** Answers the page's reads of the host's clock in the host's place, and only when the test says so. */
function hostClock(link: HcSocket) {
  link.holdFromHost(HOST_CLOCK_DOC);
  const asked = (): number[] =>
    link
      .sentFrames()
      .filter((frame) => channelOf(frame) === 0 && frame.includes(HOST_CLOCK_DOC))
      .map((frame) => JSON.parse(frame.subarray(HEADER_BYTES).toString()).id);
  let answered = 0;
  return {
    waiting: () => asked().length - answered,
    answer(now: number): void {
      for (const id of asked().slice(answered)) {
        answered += 1;
        const value = { v: 1, core: "00d1f2a3b4c5d6e7", now };
        const reply = { jsonrpc: "2.0", id, result: { name: HOST_CLOCK_DOC, value, version: 1 } };
        link.sendFromHost(Buffer.from(encodeFrame(0, FrameKind.Data, new TextEncoder().encode(JSON.stringify(reply)))));
      }
    },
  };
}

async function openTerminal(page: Page) {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  opened.push((await terminal.getAttribute("data-terminal")) ?? "");
  await expect(terminal).toContainText("$");
  await terminal.click();
  return terminal;
}

test("after the computer slept, the first keys wait for the host's clock and carry its time, never the old one", async ({
  page,
}) => {
  await page.clock.install();
  const link = await routeHcSocket(page);
  const clock = hostClock(link);
  const host = 50_000_000;
  await openTerminal(page);
  await expect.poll(clock.waiting, { message: "the page asks for the host's clock" }).toBeGreaterThan(0);
  clock.answer(host);
  await page.keyboard.press("a");
  await expect.poll(() => sentKeys(link, "a").length).toBe(1);
  expect(sentKeys(link, "a")[0], "the mark of a key before the sleep").toBeGreaterThanOrEqual(host);

  // Asleep for an hour: the wall clock and the host's have gone on, the page's running clock and its socket have not.
  await page.clock.setSystemTime(await page.evaluate((hour) => Date.now() + hour, HOUR_MS));
  const connections = link.opened();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.keyboard.press("b");
  await expect.poll(clock.waiting, { message: "the page asks again after the sleep" }).toBeGreaterThan(0);
  await page.keyboard.press("c");
  expect([sentKeys(link, "b"), sentKeys(link, "c")], "keys sent before the clock's answer").toEqual([[], []]);
  clock.answer(host + HOUR_MS);
  await expect.poll(() => [sentKeys(link, "b").length, sentKeys(link, "c").length]).toEqual([1, 1]);
  for (const at of [...sentKeys(link, "b"), ...sentKeys(link, "c")]) {
    expect(at, "the mark of a key after the sleep").toBeGreaterThan(host + HOUR_MS - 5_000);
  }
  expect(link.opened(), "the line survived").toBe(connections);
});

test("after the host refused late input, nothing typed on goes into the ended stream or the next one until Type on", async ({
  page,
}) => {
  const link = await routeHcSocket(page);
  const terminal = await openTerminal(page);
  await page.keyboard.type("echo ");
  await expect(terminal).toContainText("echo");
  const channel = channelOf(link.sentFrames().findLast((frame) => isInput(frame, "o")) ?? Buffer.alloc(4));
  const attaches = (): number => link.sent().filter((frame) => frame.includes('"method":"terminal.attach"')).length;
  const [before, attached] = [link.sentFrames().length, attaches()];

  const reason = new TextEncoder().encode(JSON.stringify({ reason: LATE_INPUT_REASON, from: 1 }));
  link.sendFromHost(Buffer.from(encodeFrame(channel, FrameKind.Close, reason)));
  await expect.poll(attaches, { message: "the page attaches again" }).toBeGreaterThan(attached);
  // The rest of the line, whose beginning stands at the prompt.
  await page.keyboard.type("ran-$((40+2))");
  await page.keyboard.press("Enter");
  const typeOn = page.getByRole("button", { name: /^Type on/u });
  // Whichever comes first: the question to the person, or the line that must not run.
  await expect
    .poll(async () => (await typeOn.isVisible()) || (await terminal.innerText()).includes("ran-42"))
    .toBe(true);
  const typed = link
    .sentFrames()
    .slice(before)
    .filter((frame) => channelOf(frame) !== 0 && frame[4] === FrameKind.Data);
  expect(typed.map((frame) => frame.subarray(HEADER_BYTES).toString()).join("")).toBe("");
  await expect(terminal).not.toContainText("ran-42");

  await typeOn.click();
  await page.keyboard.press("Control+c");
  await page.keyboard.type("echo on-$((50+3))");
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText("on-53");
});
