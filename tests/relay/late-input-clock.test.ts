import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INPUT_LATE_MS, LATE_INPUT_REASON } from "@doriface/protocol";
import { openMarkedPage } from "./support/marked-page.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { type Mesh, startMesh, TEARDOWN_MS, untilHolds } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";

/** Reads of the host's clock spread over a second: one that counts in whole seconds errs by where in it they fall. */
const READS = 5;
/** How old the inputs are to be when the line goes on. How old they were is measured. */
const AGES = [INPUT_LATE_MS + 900, INPUT_LATE_MS + 500, INPUT_LATE_MS + 200, INPUT_LATE_MS - 250, INPUT_LATE_MS - 700];
const ROUNDS = 3;

const reasonIn = (said: string): string => (JSON.parse(said) as { readonly reason: string }).reason;

interface Judged {
  readonly word: string;
  readonly became: string;
  /** What it must become; undefined where the measured age lies on both sides of the limit. */
  readonly must: string | undefined;
}

scenario("input close to the age at which it is refused (#5360)", ["join", "sync"], () => {
  const scratch = mkdtempSync(join(tmpdir(), "late-input-clock-"));
  let mesh: Mesh;
  let page: Awaited<ReturnType<typeof openMarkedPage>>;
  let behind: string;
  let sure: readonly Judged[];

  beforeAll(async () => {
    mesh = await startMesh({ names: ["a", "b"] });
    await mesh.join("a", "b");
    await untilFullMesh(mesh, ["a", "b"]);
    page = await openMarkedPage(mesh);
    behind = (await page.call("machine.list", {})).machines[0].name;
  }, 240_000);
  beforeAll(async () => {
    sure = await round(ROUNDS);
  }, 180_000);
  afterAll(async () => {
    await page?.close();
    const receipt = await mesh.dispose();
    rmSync(scratch, { recursive: true, force: true });
    expect([receipt.alive, receipt.listening]).toEqual([[], []]);
  }, TEARDOWN_MS);

  const soon = (what: string, holds: () => boolean, ms: number): Promise<void> =>
    untilHolds(mesh.onWake, what, holds, ms, 10);
  const moment = (at: number): Promise<void> => soon("a moment", () => performance.now() >= at, 30_000);

  /** One input in each of many terminals, on a line that stands still until they are about as old as is allowed. */
  const round = async (left: number): Promise<readonly Judged[]> => {
    const ran = join(scratch, String(left));
    const began = performance.now();
    const terminals = await Promise.all(
      Array.from({ length: READS * AGES.length }, async (_, at) => {
        const read = at % READS;
        const shell = await page.shell(behind, () => moment(began + 1_000 + (read * 1_000) / READS));
        const age = AGES[Math.floor(at / READS)] ?? 0;
        return { word: `${age}-${read}`, age, shell, channel: await shell.attach() };
      }),
    );

    const goOn = mesh.host("a").tap?.pause(mesh.host("b").hostId);
    const goesOn = performance.now() + Math.max(...AGES) + 100;
    const typedAt = new Map<string, number>();
    await Promise.all(
      terminals.map(async ({ word, age, shell, channel }) => {
        await moment(goesOn - age);
        typedAt.set(word, performance.now());
        shell.send(channel, `echo ${word} >> ${ran}\r`);
      }),
    );
    await moment(goesOn);
    const wentOn = performance.now();
    goOn?.();

    const became = new Map<string, { readonly what: string; readonly seenAt: number }>();
    for (const { word, channel } of terminals)
      void page.ended(channel).then((said) => became.set(word, { what: reasonIn(said), seenAt: performance.now() }));
    const allDecided = (): boolean => {
      // A shell opens the file before it writes: it can be there and empty.
      const words = existsSync(ran) ? readFileSync(ran, "utf8").split("\n").filter(Boolean) : [];
      for (const word of words) if (!became.has(word)) became.set(word, { what: "ran", seenAt: performance.now() });
      return terminals.every(({ word }) => became.has(word));
    };
    await soon("each input ran or was refused", allDecided, 30_000);

    const judged = terminals.map(({ word, shell }): Judged => {
      const typed = typedAt.get(word) ?? 0;
      const { what, seenAt } = became.get(word) ?? { what: "nothing", seenAt: 0 };
      // The host judged it after the line went on and before that was seen; the page knows its clock but for one answer.
      const old = wentOn - typed - shell.clockWithin > INPUT_LATE_MS;
      const young = seenAt - typed < INPUT_LATE_MS;
      return { word, became: what, must: old ? LATE_INPUT_REASON : young ? "ran" : undefined };
    });
    const clear = judged.filter(({ must }) => must !== undefined);
    const both = new Set(clear.map(({ must }) => must)).size === 2;
    console.log(`${clear.length} of ${judged.length} inputs lie surely on one side of the limit`);
    return both || left === 1 ? clear : round(left - 1);
  };

  test("some inputs were surely younger than the limit and some surely older", () => {
    expect(new Set(sure.map(({ must }) => must))).toEqual(new Set(["ran", LATE_INPUT_REASON]));
  });

  test("the younger ran and the older did not, wherever in a second the clock was read", () => {
    expect(sure.filter(({ became, must }) => became !== must)).toEqual([]);
  });
});
