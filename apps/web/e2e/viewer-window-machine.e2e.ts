// A viewer pane that names no machine reads its file on the machine whose window holds it, not on the core this page is
// attached to (#3393). The added machine's layout holds the pane; the page is attached to the e2e core.
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setCoreDoc } from "./core-doc.ts";
import { expect, test } from "./fixtures.ts";
import { frameText, hcFrames } from "./hc-socket.ts";
import { clearLayouts, LAYOUT_DOC } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineRow } from "./machine-switch.ts";
import { rows } from "./sidebar-measure.ts";
import { atRest } from "./at-rest.ts";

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
      for (const frame of typeof message === "string" ? [message] : hcFrames(message)) {
        const text = frameText(frame);
        if (text.includes('"method":"machine.exec"') && text.includes(path))
          reads.push(/"on":"([^"]+)"/.exec(text)?.[1] ?? null);
      }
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

test("a genuine remote miss reads local bytes and names local without rewriting the pane (#3420)", async ({
  page,
}, info) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "viewer-fallback-")));
  const path = `${dir}/local.txt`;
  writeFileSync(path, "local fallback content\n");
  setCoreDoc(
    LAYOUT_DOC,
    {
      spaces: [
        {
          folder: dir,
          id: "spc-fallback",
          name: "fallback",
          tabs: [
            {
              id: "tb-fallback",
              name: "local",
              root: {
                children: [{ content: { mod: "doriterm.file", props: { path } }, id: "p-fallback", type: "block" }],
                id: "tb-fallback",
                type: "row",
              },
            },
          ],
        },
      ],
    },
    MACHINE_NAME,
  );
  const reads: (string | null)[] = [];
  const writes: string[] = [];
  await page.routeWebSocket(/\/v1\/hc/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (typeof message === "string") {
        server.send(message);
        return;
      }
      const out: Buffer[] = [];
      let changed = false;
      for (const frame of hcFrames(message)) {
        const text = frameText(frame);
        if (text.includes('"method":"doc.set"')) writes.push(text);
        if (text.includes('"method":"machine.exec"') && text.includes(path)) {
          const on = /"on":"([^"]+)"/.exec(text)?.[1] ?? null;
          reads.push(on);
          if (on === MACHINE_NAME && frame.byteLength >= 9) {
            // The real remote reader gets a missing path; the local reader gets the existing original file.
            const payload = Buffer.from(frame.subarray(9).toString("utf8").replaceAll(path, `${path}.missing`));
            const header = Buffer.from(frame.subarray(0, 9));
            header.writeUInt32LE(payload.length, 5);
            out.push(Buffer.concat([header, payload]));
            changed = true;
            continue;
          }
        }
        out.push(frame);
      }
      server.send(changed ? Buffer.concat(out) : message);
    });
    server.onMessage((message) => socket.send(message));
  });
  await page.goto("/");
  await expect(machineRow(page)).toContainText("connected", { timeout: 20_000 });
  const group = page.getByRole("region", { name: "Spaces" }).getByRole("region", { name: MACHINE_NAME, exact: true });
  await rows(group).filter({ hasText: "fallback" }).click();
  const viewer = page.getByRole("region", { name: "local.txt viewer" });
  await expect(viewer).toContainText("local fallback content", { timeout: 15_000 });
  await expect(viewer.locator('[data-slot="viewer-machine"]')).toHaveText("Read-only · local");
  expect(reads).toEqual([MACHINE_NAME, null]);
  expect(writes.filter((write) => write.includes('"on":"local"'))).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({ path: info.outputPath("fallback-1440.png") });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.getByRole("navigation").getByRole("button", { name: "Spaces", exact: true }).click();
  await page
    .getByRole("button", { name: /^fallback\b/ })
    .first()
    .click();
  await page.getByRole("region", { name: "Tabs" }).getByRole("button").first().click();
  await expect(viewer).toContainText("local fallback content");
  await expect(viewer.locator('[data-slot="viewer-machine"]')).toHaveText("Read-only · local");
  await atRest(page);
  await page.screenshot({ path: info.outputPath("fallback-390.png") });
});
