import { type Browser, type BrowserContextOptions, expect, type Locator, type Page } from "@playwright/test";
import { type HelperProgram, pairByLink, startHelperProgram } from "./helper-program.ts";
import { routeRelaySockets } from "./relay-route.ts";

interface Ready {
  /** What a's core calls b. */
  readonly machine: string;
  readonly aHostId: string;
  readonly bHostId: string;
  /** a's own loopback address, when `loopbackToken` was given. */
  readonly loopbackUrl: string;
}

/** Two real doriface-hosts, a and b, in one mesh behind the private relay (web-mesh-hosts.ts, which lists its asks). */
export interface MeshHosts extends Ready {
  readonly ask: HelperProgram["ask"];
  /** A page paired with a, its terminals open. */
  readonly pairedPage: (
    browser: Browser,
    prepare?: (page: Page) => Promise<unknown>,
    context?: BrowserContextOptions,
  ) => Promise<Page>;
  /** Opens the shell on b from the page's list, and resolves with its terminal once it has a prompt and the keyboard. */
  readonly openOnB: (page: Page) => Promise<Locator>;
  readonly stop: () => Promise<void>;
}

/** `strangers`: b stays out of a's mesh, so a page paired with a has no other computer to go to. */
export async function startMeshHosts({
  strangers = false,
  loopbackToken,
}: { readonly strangers?: boolean; readonly loopbackToken?: string } = {}): Promise<MeshHosts> {
  const helper = await startHelperProgram("web-mesh-hosts", {
    env: {
      ...(strangers ? { MESH_JOIN: "skip" } : {}),
      ...(loopbackToken === undefined ? {} : { LOOPBACK_TOKEN: loopbackToken }),
    },
  });
  const { relayUrl, ...ready } = helper.ready as Ready & { readonly relayUrl: string };
  return {
    ...ready,
    ask: helper.ask,
    async pairedPage(browser, prepare, context) {
      const page = await (await browser.newContext({ serviceWorkers: "block", ...context })).newPage();
      await prepare?.(page);
      await routeRelaySockets(page, relayUrl);
      await pairByLink(page, await helper.ask("PAIR", "LINK "));
      return page;
    },
    async openOnB(page) {
      await page
        .getByRole("button", { name: /\bon-b\b/ })
        .filter({ hasText: ready.machine })
        .first()
        .click({ timeout: 60_000 });
      const terminal = page.locator(`[data-terminal^="${ready.machine}/"]:visible`).first();
      await expect(terminal).toContainText("$", { timeout: 30_000 });
      await terminal.click();
      return terminal;
    },
    async stop() {
      await helper.stop(90_000);
    },
  };
}

/** What `pairedPage` takes for a page `width` wide in `theme`, a phone's below 600 px. */
export function pageAt(
  width: number,
  theme: "day" | "night",
): readonly [(page: Page) => Promise<unknown>, BrowserContextOptions] {
  const narrow = width < 600;
  return [
    (page) =>
      page.addInitScript(
        (chosen) => localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] })),
        theme,
      ),
    {
      viewport: { width, height: narrow ? 844 : 900 },
      isMobile: narrow,
      hasTouch: narrow,
      colorScheme: theme === "day" ? "light" : "dark",
    },
  ];
}
