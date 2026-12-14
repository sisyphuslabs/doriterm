import { expect, type Locator, type Page, test } from "@playwright/test";
import { gridSize } from "./core-size.ts";
import { fakeSoftKeyboard, key, PHONE } from "./phone-key-bar.ts";
import { pinFonts } from "./pinned-fonts.ts";
import { type FakeRelayHost, type RelayObserver, startFakeRelayHost } from "./relay-route.ts";

// #3483: a phone whose page iOS ended (or that reloaded) opens a new E2EE session, while the host keeps the old one for
// its resume window with its `hc connect` still attached. That viewer had resized the pty (the soft keyboard was up), so
// the core kept it the size leader over the new view, which only attaches, and the reopened terminal drew at the old,
// shorter grid with the rest of the pane blank until the first input. Opened again, it must fill its pane at once.
// Playwright's own `test`: the fixtures' page writes the loopback connection before every load, so a reload would leave
// the relay host it paired with. It pins the faces as the fixtures do: with the bundled web font still loading, the
// first open fitted a column fewer than the reopen did, which drew with the font already cached.
test.use({ ...PHONE, serviceWorkers: "block" });
// A relay host and core of its own, a pairing, then a reload.
test.setTimeout(180_000);

/** The page's relay sockets, which a spec drops at once (as iOS ending the page does: no close is sent) and holds down. */
function relaySockets(): { readonly observer: RelayObserver; readonly cut: () => void; readonly restore: () => void } {
  const open = new Set<{ readonly drop: (code: number, reason: string) => void }>();
  let down = false;
  return {
    observer: {
      opened: (socket) => {
        if (down) return socket.drop(4008, "the page is gone");
        open.add(socket);
      },
    },
    cut: () => {
      down = true;
      for (const socket of open) socket.drop(4008, "the page is gone");
      open.clear();
    },
    restore: () => {
      down = false;
    },
  };
}

/** The pty's size and the grid the view draws, both read afresh: "agree <rows> <cols>" once they are the same. */
async function sizes(host: FakeRelayHost, address: string, terminal: Locator): Promise<string> {
  const [core, grid] = [await host.ptySize(address), await gridSize(terminal)];
  return core === grid ? `agree ${grid}` : `core ${core}, grid ${grid}`;
}

/** Opens the host's one shell from the phone's list, unless the page brought it back on its own. */
async function openShell(page: Page): Promise<{ readonly terminal: Locator; readonly address: string }> {
  const terminal = page.locator("[data-terminal]:visible").first();
  const listed = page.getByRole("button", { name: /existing/ }).first();
  await expect(terminal.or(listed).first()).toBeVisible({ timeout: 60_000 });
  if (!(await terminal.isVisible())) await listed.click();
  await expect(terminal).toContainText("$", { timeout: 30_000 });
  const address = await terminal.getAttribute("data-terminal");
  if (address === null || address === "") throw new Error("the terminal names no address");
  return { terminal, address };
}

test("a phone that reopens a terminal after its page was ended draws it at its own pane at once (#3483)", async ({
  page,
}) => {
  await pinFonts(page);
  await fakeSoftKeyboard(page);
  const sockets = relaySockets();
  const host = await startFakeRelayHost({ terminal: true });
  try {
    await host.route(page, sockets.observer);
    await page.goto(await host.pairingLink());
    await page.getByRole("button", { name: "They match" }).click({ timeout: 30_000 });
    await expect(page.getByRole("status").getByText("Paired")).toBeVisible({ timeout: 30_000 });
    await page
      .getByRole("link", { name: "Open terminals" })
      .or(page.getByRole("button", { name: "Open terminals" }))
      .click({ timeout: 30_000 });

    const first = await openShell(page);
    // Alone on the terminal, the phone sizes it to its own pane.
    await expect.poll(() => sizes(host, first.address, first.terminal), { timeout: 15_000 }).toMatch(/^agree /);
    const pane = await gridSize(first.terminal);

    // The keyboard comes up: the grid shrinks to the rows above it, and the phone gives the pty that size.
    await key(page, "Show keyboard").tap();
    await expect
      .poll(async () => {
        const now = await sizes(host, first.address, first.terminal);
        return now.startsWith("agree ") && now !== `agree ${pane}` ? "agree, shorter" : now;
      })
      .toBe("agree, shorter");

    // iOS ends the page in the background: its sockets go with no close sent, so the host keeps the session for a
    // resume nobody will ask for. The page then opens anew, as a relaunched web app does, once its old self is gone.
    sockets.cut();
    await page.reload({ waitUntil: "commit" });
    sockets.restore();

    const reopened = await openShell(page);
    expect(reopened.address).toBe(first.address);
    // No input: the reopened view fills its pane, and the pty has that size.
    await expect
      .poll(() => sizes(host, reopened.address, reopened.terminal), { timeout: 15_000 })
      .toBe(`agree ${pane}`);
  } finally {
    await host.stop();
  }
});
