import { execFileSync } from "node:child_process";
import { endAgent } from "./agents.ts";
import { E2E_HOST_ENV } from "./config.ts";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { readSavedEnv } from "./saved-env.ts";

// #3294: a command typed right after a reattach (here a core restart) runs, but for a moment the next prompt line
// still shows typed characters. From the frame its output appears, every frame for 3 s is sampled: the transient
// leftover is the behavior under test, so the window is the test. Each sample keeps the last non-empty row, the
// predicted cells still drawn, and the predictor's events, so a failure says which layer held the characters.
test.use({ serviceWorkers: "block" });

const opened: string[] = [];
test.afterEach(() => {
  for (const address of opened.splice(0)) endAgent("host", address);
});

const hc = (...args: string[]): string => {
  const { hc: bin, env } = readSavedEnv(E2E_HOST_ENV);
  return execFileSync(bin, args, { env: { ...process.env, ...env }, encoding: "utf8" });
};

interface Sample {
  readonly at: number;
  readonly line: string;
  readonly predicted: string;
  readonly events: readonly string[];
}

for (const round of [1, 2, 3]) {
  test(`a command typed right after a core restart leaves nothing on the next prompt line (#3294, round ${round})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto("/");
    const terminal = await openNewTerminal(page);
    opened.push((await terminal.getAttribute("data-terminal")) ?? "");
    const input = terminal.getByRole("textbox");
    await input.focus();
    await page.keyboard.type("for i in $(seq 1 60); do echo before-$i; done");
    await page.keyboard.press("Enter");
    await expect(terminal).toContainText("before-60", { timeout: 30_000 });

    hc("server", "restart");
    // As the issue types: about 2 s after the restart, while the view is reattaching. The delay is the scenario.
    await page.waitForTimeout(2_000);
    await input.focus();
    await page.keyboard.type("echo restart-$((1+1))");
    await page.keyboard.press("Enter");

    const samples = await terminal.evaluate(
      (element) =>
        new Promise<Sample[]>((done) => {
          const out: Sample[] = [];
          // oxlint-disable-next-line unicorn/consistent-function-scoping -- evaluate sends this function as source, so its helpers live inside it
          const log = (): readonly { kind: string; cause?: string }[] =>
            (Reflect.get(window, "__dorifacePredictLog") as { kind: string; cause?: string }[] | undefined) ?? [];
          let seen = log().length;
          let start = 0;
          const frame = (now: number): void => {
            const rows = [...element.querySelectorAll(".term-grid .term-row:not(.term-scrollback-row)")]
              .map((row) => (row.textContent ?? "").replace(/\s+$/, ""))
              .filter((text) => text !== "");
            const last = rows.at(-1) ?? "";
            if (start === 0) {
              if (!rows.some((text) => text === "restart-2")) {
                requestAnimationFrame(frame);
                return;
              }
              start = now;
            }
            const events = log()
              .slice(seen)
              .map((event) => `${event.kind}${event.cause ? `:${event.cause}` : ""}`);
            seen = log().length;
            const predicted = [...element.querySelectorAll(".term-prediction-cell")]
              .map((cell) => cell.textContent ?? "")
              .join("");
            out.push({ at: Math.round(now - start), line: last, predicted, events });
            if (now - start < 3_000) requestAnimationFrame(frame);
            else done(out);
          };
          requestAnimationFrame(frame);
        }),
    );
    const bad = samples.filter((sample) => sample.line !== "$" || sample.predicted !== "");
    test
      .info()
      .annotations.push({ type: "frames", description: `${samples.length} frames, ${bad.length} with leftovers` });
    expect(bad.slice(0, 8), JSON.stringify(bad.slice(0, 8))).toEqual([]);
  });
}
