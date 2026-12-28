import { expect, test } from "bun:test";
import { gitShow } from "../src/git-show.ts";
import { inspectorApi } from "../src/inspector.ts";
import { fileJournal } from "../src/journal.ts";
import { rawOf } from "../src/json.ts";
import type { Rpc } from "../src/rpc.ts";
import { docsCore } from "./support/docs-core.ts";
import { scratchDir } from "./support/scratch.ts";

const TERMINAL = { id: "p1", type: "block", content: { terminal: "t2" } };
const window = () => {
  const core = docsCore(
    {
      spaces: [
        {
          id: "sp1",
          name: "site",
          folder: "/srv/site",
          tabs: [{ id: "tb1", name: "web", root: { id: "s1", type: "row", children: [TERMINAL] } }],
        },
      ],
    },
    ["t2"],
  );
  const deps = { rpc: core.rpc, journal: fileJournal(`${scratchDir()}/journal.json`) };
  return { core, show: gitShow(deps, inspectorApi(core.rpc)) };
};

const diffBlocks = (layout: unknown) =>
  JSON.stringify(layout).match(/"mod":"doriterm\.changes","props":\{[^}]*\}/g) ?? [];

test("show opens the diff beside a pane and selects the file in the space's Changes", async () => {
  const { core, show } = window();
  const shown = await show("/srv/site/src/app.ts", { beside: "t2" });
  expect(shown).toMatchObject({ written: true, path: "src/app.ts" });
  expect(shown.pane).toMatch(/^local\/tb1\/p[0-9a-f]+$/);
  expect(diffBlocks(await core.rpc("doc.get", { name: "herdr-app" }))).toEqual([
    '"mod":"doriterm.changes","props":{"folder":"/srv/site","mode":"inline","path":"src/app.ts"}',
  ]);
  expect(rawOf(core.ui()["inspector"])["sp1"]).toEqual({
    open: true,
    tab: "changes",
    changes: { folder: "/srv/site", path: "src/app.ts", mode: "inline" },
  });
});

test("a second show replaces the diff in the same pane, and the same diff again writes nothing", async () => {
  const { core, show } = window();
  const first = await show("src/app.ts", { beside: "t2" });
  const second = await show("README.md", { mode: "split" });
  expect(second.pane).toBe(first.pane);
  expect(diffBlocks(await core.rpc("doc.get", { name: "herdr-app" }))).toEqual([
    '"mod":"doriterm.changes","props":{"folder":"/srv/site","mode":"split","path":"README.md"}',
  ]);
  expect((await show("README.md", { mode: "split" })).written).toBe(false);
});

test("without beside the diff gets its own tab; a path outside the work tree is refused", async () => {
  const { core, show } = window();
  await show("a.txt");
  expect(JSON.stringify(await core.rpc("doc.get", { name: "herdr-app" }))).toContain(
    '"name":"a.txt"',
  );
  await expect(show("/etc/passwd")).rejects.toMatchObject({ code: "usage" });
});

test("of two shows at once, Changes selects the file the pane shows, whichever write is last", async () => {
  const { core, show } = window();
  const paneTaken = Promise.withResolvers<void>();
  const otherDone = Promise.withResolvers<void>();
  // The first show has its pane, and writes Changes only after the second one is through.
  let paneWritten = false;
  const rpc: Rpc = async (method, params = {}, signal) => {
    const ui = params["name"] === "doriterm.ui";
    if (paneWritten && ui) await otherDone.promise;
    const reply = await core.rpc(method, params, signal);
    if (method === "doc.set" && !ui) {
      paneWritten = true;
      paneTaken.resolve();
    }
    return reply;
  };
  const journal = fileJournal(`${scratchDir()}/journal.json`);
  const first = gitShow({ rpc, journal }, inspectorApi(rpc))("src/app.ts", { beside: "t2" });
  await paneTaken.promise;

  await show("README.md");
  otherDone.resolve();
  await first;

  const file = { folder: "/srv/site", path: "README.md", mode: "inline" };
  expect(rawOf(core.ui()["inspector"])["sp1"]).toMatchObject({ changes: file });
  expect(diffBlocks(await core.rpc("doc.get", { name: "herdr-app" }))).toEqual([
    '"mod":"doriterm.changes","props":{"folder":"/srv/site","mode":"inline","path":"README.md"}',
  ]);
});
