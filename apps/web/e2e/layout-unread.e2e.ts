import type { Page } from "@playwright/test";
import { HEADER_BYTES, encodeFrame, FrameKind, RPC_CHANNEL } from "@doriface/protocol";
import { endAgent, startShell } from "./agents.ts";
import { frameText, hcFrames } from "./hc-socket.ts";
import { expect, test } from "./fixtures.ts";
import { LAYOUT_DOC, paneOf, seedSpaces } from "./layout-doc.ts";
import { MACHINE_NAME } from "./machine.ts";

test.use({ serviceWorkers: "block" });

const REASON = "doc.get did not answer in time";

/**
 * Fails the page's reads of one machine's layout document with an error reply, forwarding every other frame, until
 * `succeed` lifts it (#2446). `on` undefined is this core's document.
 */
async function failLayoutReads(page: Page, on: string | undefined) {
  let failing = true;
  await page.routeWebSocket(/\/v1\/hc/, (socket) => {
    const host = socket.connectToServer();
    socket.onMessage((message) => {
      if (typeof message === "string") return host.send(message);
      const kept: Buffer[] = [];
      for (const frame of hcFrames(Buffer.from(message))) {
        const text = frameText(frame);
        if (!failing || !text.includes('"method":"doc.get"')) {
          kept.push(frame);
          continue;
        }
        const req = JSON.parse(frame.subarray(HEADER_BYTES).toString("utf8")) as {
          id?: number;
          params?: { name?: string; on?: string };
        };
        if (req.params?.name !== LAYOUT_DOC || req.params?.on !== on) {
          kept.push(frame);
          continue;
        }
        const reply = JSON.stringify({
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32000, message: REASON, data: { kind: "timeout" } },
        });
        socket.send(Buffer.from(encodeFrame(RPC_CHANNEL, FrameKind.Data, Buffer.from(reply))));
      }
      const whole = kept.length === 1 ? kept[0] : kept.length > 1 ? Buffer.concat(kept) : undefined;
      if (whole !== undefined) host.send(whole);
    });
    host.onMessage((message) => socket.send(message));
  });
  return {
    succeed: () => {
      failing = false;
    },
  };
}

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

test("desktop: a failing layout read is named and explained over another machine's tab, then clears when read", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const coreTab = startShell("host", "unread-core");
  const remoteTab = startShell("machine", "unread-remote");
  try {
    seedSpaces([
      { id: "spc-core", name: "core-space", folder: "/tmp", tabs: [{ id: "tb-core", name: "", terminal: coreTab }] },
    ]);
    seedSpaces(
      [
        {
          id: "spc-remote",
          name: "remote-space",
          folder: "/tmp",
          tabs: [{ id: "tb-remote", name: "", terminal: remoteTab }],
        },
      ],
      MACHINE_NAME,
    );
    const link = await failLayoutReads(page, undefined);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/");
    const remote = page.locator(`[data-terminal="${MACHINE_NAME}/${remoteTab}"]`);
    await expect(remote).toContainText("$", { timeout: 30_000 });

    const notice = page.getByRole("status").filter({ hasText: "Could not read the tabs on studio" });
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(notice).toContainText(REASON);
    await expect(page.locator(`[data-terminal="${coreTab}"]`)).toHaveCount(0);
    const [noticeBox, paneBox] = [
      await notice.boundingBox(),
      await paneOf(page, `${MACHINE_NAME}/${remoteTab}`).boundingBox(),
    ];
    expect(noticeBox).not.toBeNull();
    expect(paneBox).not.toBeNull();
    if (noticeBox !== null && paneBox !== null) expect(overlaps(noticeBox, paneBox)).toBe(false);
    expect(
      await notice.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }),
    ).toBe(true);

    link.succeed();
    await expect(notice).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator(`[data-terminal="${coreTab}"]`)).toBeVisible({ timeout: 15_000 });
  } finally {
    endAgent("host", coreTab);
    endAgent("machine", remoteTab);
  }
});

test("phone at 390 px: the Spaces screen names a failed layout read and clears it when read", async ({ page }) => {
  test.setTimeout(90_000);
  const coreTab = startShell("host", "unread-phone-core");
  const remoteTab = startShell("machine", "unread-phone-remote");
  try {
    seedSpaces([
      {
        id: "spc-core",
        name: "core-space",
        folder: "/tmp",
        tabs: [{ id: "tb-core", name: "", terminal: coreTab }],
      },
    ]);
    seedSpaces(
      [
        {
          id: "spc-remote",
          name: "remote-space",
          folder: "/tmp",
          tabs: [{ id: "tb-remote", name: "", terminal: remoteTab }],
        },
      ],
      MACHINE_NAME,
    );
    const link = await failLayoutReads(page, MACHINE_NAME);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?v=spaces");
    await expect(page.getByRole("heading", { name: "Spaces", level: 1 })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("core-space").first()).toBeVisible({ timeout: 15_000 });

    const notice = page.getByRole("status").filter({ hasText: "Could not read the tabs on build-box" });
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(notice).toContainText(REASON);
    expect(
      await notice.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }),
    ).toBe(true);

    link.succeed();
    await expect(notice).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByText("remote-space").first()).toBeVisible({ timeout: 15_000 });
  } finally {
    endAgent("host", coreTab);
    endAgent("machine", remoteTab);
  }
});

test("desktop at 1280 px: a short failure keeps the panes' height and the inline notice waits 3 s", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const coreTab = startShell("host", "unread-height-core");
  const remoteTab = startShell("machine", "unread-height-remote");
  try {
    seedSpaces([
      { id: "spc-core", name: "core-space", folder: "/tmp", tabs: [{ id: "tb-core", name: "", terminal: coreTab }] },
    ]);
    seedSpaces(
      [
        {
          id: "spc-remote",
          name: "remote-space",
          folder: "/tmp",
          tabs: [{ id: "tb-remote", name: "", terminal: remoteTab }],
        },
      ],
      MACHINE_NAME,
    );
    const link = await failLayoutReads(page, undefined);
    const start = Date.now();
    await page.clock.install({ time: start });
    await page.clock.pauseAt(start + 1_000);
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto("/");
    const remote = page.locator(`[data-terminal="${MACHINE_NAME}/${remoteTab}"]`);
    await expect(remote).toBeAttached({ timeout: 30_000 });
    const notice = page.getByRole("status").filter({ hasText: "Could not read the tabs on studio" });
    const pane = paneOf(page, `${MACHINE_NAME}/${remoteTab}`);
    const before = await pane.boundingBox();
    expect(before).not.toBeNull();
    await page.clock.runFor(500);
    await expect(notice).toHaveCount(0);
    const during = await pane.boundingBox();
    expect(during?.height).toBe(before?.height);
    await page.clock.runFor(2_500);
    await expect(notice).toBeVisible();
    expect(await pane.boundingBox()).not.toEqual(before);
    link.succeed();
    await page.clock.runFor(3_000);
    await expect(notice).toHaveCount(0);
    const restored = paneOf(page, coreTab);
    await expect(restored).toBeAttached();
    expect((await restored.boundingBox())?.height).toBe(before?.height);
    await page.clock.runFor(5_000);
    await expect(notice).toHaveCount(0);
    expect((await restored.boundingBox())?.height).toBe(before?.height);
  } finally {
    endAgent("host", coreTab);
    endAgent("machine", remoteTab);
  }
});
