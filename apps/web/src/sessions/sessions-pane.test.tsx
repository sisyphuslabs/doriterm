import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Restorable } from "./restorable.ts";
import { SessionsPane } from "./sessions-pane.tsx";

const NOW = 100 * 60_000;
const row = (address: string, command: readonly string[], rerun: boolean): Restorable => ({
  address,
  name: address === "build-box/t1" ? "api" : (command[0] ?? ""),
  machine: "build-box",
  folder: "~/api",
  command,
  endedMs: NOW - 14 * 60_000,
  rerun,
});
const none = (): void => undefined;

test("lists each stopped terminal with Restore, and one Restore all for every row", () => {
  const html = renderToStaticMarkup(
    <SessionsPane
      rows={[row("build-box/t1", ["bun", "run", "dev"], false), row("build-box/t2", ["omo"], true)]}
      now={NOW}
      onRestore={none}
      onDismiss={none}
      onPeek={none}
    />,
  );
  expect(html).toContain("build-box restarted 14m ago");
  expect(html).toContain("api");
  expect(html).toContain("bun run dev");
  expect(html).toContain("typed at the prompt, not run");
  expect(html).toContain("Restore all 2");
  expect(html.match(/>Restore</g)?.length).toBe(2);
});

test("lists what runs now under the restorable ones, each with Show", () => {
  const html = renderToStaticMarkup(
    <SessionsPane
      rows={[row("build-box/t1", ["bun", "run", "dev"], false)]}
      now={NOW}
      onRestore={none}
      onDismiss={none}
      running={[
        {
          address: "t3",
          title: "deploy",
          where: "website \u00b7 this machine",
          status: "blocked",
          startedMs: NOW - 120_000,
        },
      ]}
      onShow={none}
      onPeek={none}
    />,
  );
  expect(html).toContain("Running now");
  expect(html).toContain("deploy");
  expect(html).toContain("website \u00b7 this machine");
  expect(html).toContain(">Show<");
  // Peek opens what runs, before Show; a stopped terminal has nothing running to open, only Restore.
  expect(html.match(/>Peek</g)?.length).toBe(1);
  expect(html.indexOf(">Peek<")).toBeGreaterThan(html.indexOf(">Restore<"));
  expect(html.indexOf(">Peek<")).toBeLessThan(html.indexOf(">Show<"));
});

test("with nothing to restore it says so instead of drawing an empty list", () => {
  const html = renderToStaticMarkup(
    <SessionsPane rows={[]} now={NOW} onRestore={none} onDismiss={none} onPeek={none} />,
  );
  expect(html).toContain("Nothing to restore");
  expect(html).not.toContain("Restore all");
});
