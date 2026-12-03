// A viewer pane that names no machine reads its file on the machine whose window holds it, not on the core this page is
// attached to (#3393). The added machine's layout holds the pane; the page is attached to the e2e core.
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { frameText } from "./hc-socket.ts";
import { clearLayouts, LAYOUT_DOC } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineRow } from "./machine-switch.ts";
import { rows } from "./sidebar-measure.ts";

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } });

test.afterEach(() => clearLayouts());

test("a viewer pane with no `on` in another machine's window reads the file on that machine (#3393)", async ({
  page,
}) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-window-")));
  const path = `${dir}/notes.txt`;
  writeFileSync(path, "read on the window's machine\n");
  const block = { content: { mod: "doriterm.file", props: { path } }, id: "p-view", type: "block" };
  setCoreDoc(
    LAYOUT_DOC,
    {
      spaces: [
        {
          folder: dir,
          id: "spc-window",
          name: "window",
          tabs: [{ id: "tb-view", name: "notes", root: { children: [block], id: "tb-view", type: "row" } }],
        },
      ],
    },
    MACHINE_NAME,
  );
  // Every read the page asks for, by the machine it names (none: the attached core).
  const reads: (string | null)[] = [];
  await page.routeWebSocket(/\/v1\/hc/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const text = frameText(message);
      if (text.includes('"method":"machine.exec"') && text.includes(path))
        reads.push(/"on":"([^"]+)"/.exec(text)?.[1] ?? null);
      server.send(message);
    });
    server.onMessage((message) => socket.send(message));
  });

  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
  const group = page.getByRole("region", { name: "Spaces" }).getByRole("region", { name: MACHINE_NAME, exact: true });
  await rows(group).filter({ hasText: "window" }).click();
  const viewer = page.getByRole("region", { name: "notes.txt viewer" });
  await expect(viewer).toContainText("read on the window's machine", { timeout: 15_000 });
  expect(reads.length).toBeGreaterThan(0);
  expect(new Set(reads)).toEqual(new Set([MACHINE_NAME]));
});
