import type { Page } from "@playwright/test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "./fixtures.ts";

test.use({ viewport: { width: 1440, height: 900 } });

/**
 * The e2e web build behind a proxy on its own origin (so its service worker is this spec's alone). After `deploy()` its
 * /sw.js names another revision of the page: to the browser, the next build's worker. Neither Playwright's routes nor CDP's Fetch
 * see a worker's own update check, so the change has to come from the server.
 */
async function deployableSite(
  upstream: string,
): Promise<{ url: string; deploy(): void; pageOfAnotherBuild(served: boolean): void; close(): Promise<void> }> {
  let deployed = false;
  let otherPage = false;
  const server: Server = createServer((request, response) => {
    void (async () => {
      const path = request.url ?? "/";
      if (path.startsWith("/index.html")) {
        response.writeHead(307, { location: path.replace("/index.html", "/") });
        response.end();
        return;
      }
      const answer = await fetch(new URL(path, upstream));
      const body = Buffer.from(await answer.arrayBuffer());
      const next = deployed && path.startsWith("/sw.js");
      // The worker follows that redirect as a plain fetch; a visit to the same page is a navigation.
      const other = otherPage && path === "/" && request.headers["sec-fetch-mode"] === "cors";
      response.writeHead(answer.status, {
        "content-type": answer.headers.get("content-type") ?? "application/octet-stream",
        "cache-control": "no-cache",
      });
      // The next build's page is a new entry of its list, so its worker fetches it instead of keeping the one it has.
      if (next)
        response.end(
          String(body).replace(/"revision":"\w+","url":"index.html"/, `"revision":"next","url":"index.html"`),
        );
      else response.end(other ? Buffer.concat([body, Buffer.from("<!-- another build -->")]) : body);
    })().catch((error: unknown) => {
      response.writeHead(502);
      response.end(String(error));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/`,
    deploy: () => {
      deployed = true;
    },
    pageOfAnotherBuild: (served) => {
      otherPage = served;
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        // The page is still open in finally. Don't wait for it to release the proxy's HTTP connections.
        server.closeAllConnections();
      }),
  };
}

test("the update proxy closes while an upstream request is still in flight", async () => {
  const received = Promise.withResolvers<void>();
  const upstream = createServer(() => received.resolve());
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const { port } = upstream.address() as AddressInfo;
  try {
    const site = await deployableSite(`http://127.0.0.1:${port}/`);
    const request = fetch(site.url).then(
      () => "answered",
      () => "disconnected",
    );
    // No response is released until after the proxy has closed. An idle keep-alive would miss this case.
    await received.promise;
    await site.close();
    expect(await request).toBe("disconnected");
  } finally {
    upstream.close();
    upstream.closeAllConnections();
  }
});

const registration = (page: Page): Promise<{ readonly controlled: boolean; readonly waiting: boolean }> =>
  page.evaluate(async () => {
    const found = await navigator.serviceWorker.getRegistration();
    return { controlled: navigator.serviceWorker.controller !== null, waiting: (found?.waiting ?? null) !== null };
  });

test("a waiting service worker lights the Settings dot, and Reload to update applies it (#217)", async ({
  page,
  baseURL,
}) => {
  const site = await deployableSite(baseURL ?? "");
  try {
    await page.goto(site.url);
    const settings = page.getByRole("complementary", { name: "Workspace" }).getByRole("link", { name: /^Settings\b/ });
    await expect(settings).toHaveAccessibleName("Settings", { timeout: 20_000 });
    await expect.poll(() => registration(page), { timeout: 20_000 }).toEqual({ controlled: true, waiting: false });

    site.deploy();
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.getRegistration())?.update();
    });

    await expect(settings).toHaveAccessibleName("Settings, update ready", { timeout: 20_000 });
    expect(await registration(page)).toEqual({ controlled: true, waiting: true });

    await settings.click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.evaluate(() => Reflect.set(window, "beforeReload", true));
    const reloaded = page.waitForEvent("load", { timeout: 20_000 });
    await page.getByRole("button", { name: "Reload to update" }).click();
    await reloaded;

    // The page reloaded under the worker that waited: none waits any more, and nothing is left to update.
    expect(await page.evaluate(() => Reflect.get(window, "beforeReload") ?? false)).toBe(false);
    await expect.poll(() => registration(page), { timeout: 20_000 }).toEqual({ controlled: true, waiting: false });
    await expect(page.getByRole("button", { name: "Reload to update" })).toHaveCount(0);
  } finally {
    await site.close();
  }
});

test.describe("on the phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("a waiting service worker lights the dot on the header's Settings gear (#422), and Settings opens on Reload to update (#2914)", async ({
    page,
    baseURL,
  }) => {
    const site = await deployableSite(baseURL ?? "");
    try {
      await page.goto(site.url);
      // The phone's Settings is the round gear at the list header's end; the bottom tabs hold Agents and Spaces only (#3061
      // D3, item 11).
      const settings = page.locator("header[data-phone-top]").getByRole("link", { name: /^Settings\b/ });
      await expect(settings).toHaveAccessibleName("Settings", { timeout: 20_000 });
      await expect(settings.locator('[data-slot="settings-dot"]')).toHaveCount(0);
      await expect.poll(() => registration(page), { timeout: 20_000 }).toEqual({ controlled: true, waiting: false });

      site.deploy();
      await page.evaluate(async () => {
        await (await navigator.serviceWorker.getRegistration())?.update();
      });
      await expect(settings).toHaveAccessibleName("Settings, update ready", { timeout: 20_000 });
      await expect(settings.locator('[data-slot="settings-dot"]')).toHaveCount(1);

      // The phone's first Settings screen, its list of sections, carries the update: no section has to be opened first.
      await settings.click();
      await expect(page).toHaveURL(/\/settings$/);
      await expect(page.locator("[data-settings-list]")).toBeVisible();
      await expect(page.getByRole("button", { name: "Reload to update" })).toBeVisible();
    } finally {
      await site.close();
    }
  });
});

test("a worker whose page comes from another build is not installed, and is once both agree (#4995)", async ({
  page,
  baseURL,
}) => {
  const site = await deployableSite(baseURL ?? "");
  try {
    site.pageOfAnotherBuild(true);
    await page.goto(site.url);
    // Registers what the app registers and answers the state its install ends in.
    const install = (): Promise<string> =>
      page.evaluate(async () => {
        const worker = (await navigator.serviceWorker.register("/sw.js")).installing;
        if (worker === null) return "none installing";
        return new Promise<string>((resolve) => {
          const settle = (): void => {
            if (worker.state === "activated" || worker.state === "redundant") resolve(worker.state);
          };
          worker.addEventListener("statechange", settle);
          settle();
        });
      });
    await expect.poll(install, { timeout: 20_000 }).toBe("redundant");
    expect(await registration(page)).toEqual({ controlled: false, waiting: false });

    site.pageOfAnotherBuild(false);
    await page.reload();
    await expect.poll(() => registration(page), { timeout: 20_000 }).toEqual({ controlled: true, waiting: false });

    // An installed app keeps its worker and its page, and is offered nothing until a later visit finds both agree.
    site.deploy();
    site.pageOfAnotherBuild(true);
    const refused = page.evaluate(async () => {
      const found = await navigator.serviceWorker.getRegistration();
      if (found === undefined) return "not registered";
      return new Promise<string>((resolve) => {
        found.addEventListener("updatefound", () => {
          const worker = found.installing;
          worker?.addEventListener("statechange", () => resolve(worker.state));
        });
        found.update().catch(() => undefined);
      });
    });
    expect(await refused).toBe("redundant");
    const settings = page.getByRole("complementary", { name: "Workspace" }).getByRole("link", { name: /^Settings\b/ });
    await expect(settings).toHaveAccessibleName("Settings");
    expect(await registration(page)).toEqual({ controlled: true, waiting: false });
    site.pageOfAnotherBuild(false);
    await page.reload();
    await expect(settings).toHaveAccessibleName("Settings, update ready", { timeout: 20_000 });
  } finally {
    await site.close();
  }
});

test("a stale chunk in a controlled app finds the new worker and reloads without a browser button (#4345)", async ({
  page,
  baseURL,
}) => {
  const site = await deployableSite(baseURL ?? "");
  try {
    await page.goto(site.url);
    await expect.poll(() => registration(page), { timeout: 20_000 }).toEqual({ controlled: true, waiting: false });
    site.deploy();
    const loaded = page.waitForEvent("load", { timeout: 20_000 });
    await page.evaluate(() => {
      window.dispatchEvent(
        Object.assign(new Event("vite:preloadError", { cancelable: true }), {
          payload: new TypeError("Importing a module script failed."),
        }),
      );
    });
    await loaded;
    await expect(page.getByRole("heading", { name: "Agents" })).toBeVisible();
    await expect.poll(() => registration(page), { timeout: 20_000 }).toEqual({ controlled: true, waiting: false });
  } finally {
    await site.close();
  }
});
