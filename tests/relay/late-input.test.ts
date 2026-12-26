import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir, uptime } from "node:os";
import { join } from "node:path";
import { INPUT_LATE_MS } from "@doriface/protocol";
import { openMarkedPage, PASTE } from "./support/marked-page.ts";
import { untilFullMesh } from "./support/mesh/echo.ts";
import { type Mesh, startMesh, TEARDOWN_MS } from "./support/mesh/mesh.ts";
import { scenario } from "./support/mesh/present.ts";

scenario("input typed into a silent line (#5286)", ["join", "sync"], () => {
  const scratch = mkdtempSync(join(tmpdir(), "late-input-"));
  let mesh: Mesh;
  let page: Awaited<ReturnType<typeof openMarkedPage>>;
  let behind: string;

  beforeAll(async () => {
    mesh = await startMesh({ names: ["a", "b"] });
    await mesh.join("a", "b");
    await untilFullMesh(mesh, ["a", "b"]);
    page = await openMarkedPage(mesh);
    behind = (await page.call("machine.list", {})).machines[0].name;
  }, 240_000);
  afterAll(async () => {
    await page?.close();
    const receipt = await mesh.dispose();
    rmSync(scratch, { recursive: true, force: true });
    expect([receipt.alive, receipt.listening]).toEqual([[], []]);
  }, TEARDOWN_MS);

  /** Waits until this computer, whose clock both hosts read, has run on by `seconds`: the silence, not a guess at it. */
  const silence = (seconds: number): Promise<void> => {
    const since = uptime();
    return mesh.until(`${seconds} s of silence`, () => uptime() - since >= seconds, (seconds + 5) * 1000);
  };

  /** The ends of these streams the page has been told so far, by channel: a wait can look for the wrong one as well. */
  const endsOf = (channels: readonly number[]): ReadonlyMap<number, string> => {
    const ends = new Map<number, string>();
    for (const channel of channels) void page.ended(channel).then((said) => ends.set(channel, said));
    return ends;
  };

  /** The line that goes silent: every terminal but `near` is on the last computer, and the page on the first. */
  const lines = [
    ["between the two computers", () => mesh.host("a").tap?.pause(mesh.host("b").hostId)],
    ["between the page and its first computer", () => page.own.pause(mesh.host("a").hostId)],
  ] as const;
  for (const [where, pause] of lines) {
    describe(where, () => {
      let afterShort: readonly string[];
      let ends: readonly (string | undefined)[];
      let refusedAgain: readonly string[];
      let afterLong: readonly string[];
      let firstLate: number;

      beforeAll(async () => {
        const ran = join(scratch, crypto.randomUUID());
        const line = (word: string): string => `echo ${word} >> ${ran}`;
        const words = (): string[] => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n") : []);
        const keys = await page.shell(behind);
        const pasted = await page.shell(behind);
        const script = await page.shell(behind);
        const near = await page.shell();
        expect(near.clock.core).not.toBe(keys.clock.core);
        const [k, p, s, a] = [await keys.attach(), await pasted.attach(), await script.attach(), await near.attach()];

        const goOn = pause();
        const twoLines = `${line("far-1")}\r${line("far-2")}\r`;
        keys.type(k, twoLines);
        near.type(a, `${line("near-1")}\r${line("near-2")}\r`);
        await silence(3);
        goOn?.();
        await mesh.until("what was typed into the short silence ran", () => words().length >= 4);
        afterShort = words();

        const goOnLate = pause();
        firstLate = twoLines.length;
        keys.type(k, `${line("late-keys")}\r`);
        pasted.send(p, line("late-enter"), PASTE);
        pasted.send(p, "\r", { behindPaste: true });
        script.send(s, `${line("late-paste")}\n`, { ...PASTE, breaks: true });
        // Two steps of that clock more than input may wait.
        await silence(INPUT_LATE_MS / 1000 + 2);
        goOnLate?.();
        const late = endsOf([k, p, s]);
        await mesh.until("the late input was refused, or ran", () => late.size === 3 || words().length > 4);
        ends = [k, p, s].map((channel) => late.get(channel));

        near.type(a, `${line("near-again")}\r`);
        // Only the paste without its Enter stands there as half a line. Ctrl+U takes it away in the terminal itself; at a
        // Ctrl+C a busy shell drops what is typed right behind it as well.
        const anew = [
          [keys, line("keys")],
          [pasted, `\u0015${line("pasted")}`],
          [script, line("script")],
        ] as const;
        const channels = await Promise.all(anew.map(([shell]) => shell.attach()));
        const again = endsOf(channels);
        for (const [at, [shell, text]] of anew.entries()) shell.type(channels[at] ?? 0, `${text}\r`);
        const typed = ["near-again", "keys", "pasted", "script"];
        await mesh.until(
          "what was typed after the silence ran, or was refused",
          () => again.size > 0 || typed.every((word) => words().includes(word)),
        );
        refusedAgain = [...again.values()];
        afterLong = words().slice(afterShort.length);
      }, 120_000);

      test("what is typed into a short silence runs once and in order, in a terminal on either computer", () => {
        expect(afterShort.filter((word) => word.startsWith("far"))).toEqual(["far-1", "far-2"]);
        expect(afterShort.filter((word) => word.startsWith("near"))).toEqual(["near-1", "near-2"]);
      });

      test("after more than 10 s neither the keys, the Enter behind a paste nor the pasted line runs", () => {
        expect(ends).toEqual([firstLate, 1, 0].map((from) => `{"reason":"late_input","from":${from}}`));
        expect(refusedAgain).toEqual([]);
        expect(afterLong.toSorted()).toEqual(["keys", "near-again", "pasted", "script"]);
      });
    });
  }

  describe("between the two computers, long enough for the first to open a new line", () => {
    let dialsMeanwhile: number;
    let ran: readonly string[];

    beforeAll(async () => {
      const file = join(scratch, "replaced");
      const line = (word: string): string => `echo ${word} >> ${file}\r`;
      const words = (): string[] => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : []);
      const marked = await page.shell(behind);
      const plain = await page.shell(behind);
      const [m, p] = [await marked.attach(), await plain.attach()];
      const { tap } = mesh.host("a");
      const dials = (): number => tap?.dials().filter((id) => id === mesh.host("b").hostId).length ?? 0;

      const before = dials();
      const goOn = tap?.pause(mesh.host("b").hostId);
      marked.type(m, line("late"));
      page.unmarked(p, line("late-without-a-mark"));
      await silence(63);
      dialsMeanwhile = dials() - before;
      goOn?.();
      // What has no mark still runs: the old line delivers what was sent into it, though a new one has replaced it.
      await mesh.until("the old line delivered", () => words().length > 0);
      const next = await marked.attach();
      const again = endsOf([next]);
      marked.type(next, line("anew"));
      await mesh.until(
        "what was typed on the new line ran, or was refused",
        () => again.size > 0 || words().includes("anew"),
      );
      ran = words();
    }, 120_000);

    test("the late input arrives on the old line and is refused there too", () => {
      expect(dialsMeanwhile).toBeGreaterThan(0);
      expect(ran).toEqual(["late-without-a-mark", "anew"]);
    });
  });
});
