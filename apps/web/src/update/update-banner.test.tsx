import { TooltipProvider } from "@doriface/ui";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { StorageLike } from "../storage/guarded.ts";
import { UpdateBanner } from "./update-banner.tsx";
import { UpdateStore } from "./update-store.ts";

const emptyStorage = (): StorageLike => ({
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
});

const renderBanner = (store: UpdateStore): string =>
  renderToStaticMarkup(
    <TooltipProvider>
      <UpdateBanner store={store} />
    </TooltipProvider>,
  );

describe("UpdateBanner (#3831)", () => {
  test("renders nothing when up to date", () => {
    const store = new UpdateStore(emptyStorage());
    expect(renderBanner(store)).toBe("");
  });

  test("renders version, update action, skip-version, and dismiss controls for a staged release", () => {
    const store = new UpdateStore(emptyStorage());
    store.set({ apply: "restart", version: "2.4.0", run: () => undefined });
    const html = renderBanner(store);

    expect(html).toContain('data-slot="update-banner"');
    expect(html).toContain("Doriterm 2.4.0 is ready");
    expect(html).toContain("Restart to update");
    expect(html).toContain("Don&#x27;t show again");
    expect(html).toContain("Dismiss update banner");
  });

  test("renders reload action and omits skip-version when no version is provided", () => {
    const store = new UpdateStore(emptyStorage());
    store.set({ apply: "reload", run: () => undefined });
    const html = renderBanner(store);

    expect(html).toContain("A new version is ready");
    expect(html).toContain("Reload to update");
    expect(html).not.toContain("Don&#x27;t show again");
    expect(html).toContain("Dismiss update banner");
  });

  test("renders nothing after dismiss or skipVersion", () => {
    const store = new UpdateStore(emptyStorage());
    store.set({ apply: "restart", version: "2.4.0", run: () => undefined });
    store.skipVersion();
    expect(renderBanner(store)).toBe("");
  });
});
