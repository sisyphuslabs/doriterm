import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HcConnection } from "@doriface/client";
import { ToastProvider } from "@doriface/ui";
import { act } from "react";
// React DOM loads here, before happy-dom is registered, as it does in every other file: it keeps the queueMicrotask and
// setTimeout it finds as it loads, and happy-dom's stop running once this file unregisters it, so a React DOM loaded
// under happy-dom never flushes a render again in any file run after this one in the same process (#4043).
import { createRoot } from "react-dom/client";

let home = "";

beforeAll(() => {
  GlobalRegistrator.register();
  home = mkdtempSync(join(tmpdir(), "viewer-pane-"));
  mkdirSync(join(home, "repo/.git"), { recursive: true });
  mkdirSync(join(home, "repo/docs"), { recursive: true });
  mkdirSync(join(home, "repo/assets"), { recursive: true });
  mkdirSync(join(home, "elsewhere"), { recursive: true });
  writeFileSync(join(home, "repo/assets/inside.png"), "inside-bytes");
  writeFileSync(join(home, "elsewhere/outside.png"), "outside-bytes");
  writeFileSync(
    join(home, "repo/docs/README.md"),
    "# Readme\n\n![inside](../assets/inside.png)\n\n![outside](../../elsewhere/outside.png)\n",
  );
});

afterAll(async () => {
  await new Promise((drained) => setImmediate(drained));
  await GlobalRegistrator.unregister();
  rmSync(home, { recursive: true, force: true });
});

/** A connection whose `machine.exec` runs the argv on this machine, as a core would; it records every reply. */
function localConnection(onImageReads: (count: number) => void) {
  const replies: { argv: readonly string[]; code: number; stdout: string }[] = [];
  const connection = {
    hello: { core: { id: "core" } },
    call: async (method: string, params: { argv: string[] }) => {
      if (method !== "machine.exec") throw new Error(`Unexpected call ${method}`);
      const done = Bun.spawn(params.argv, { env: { ...process.env, HOME: home }, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, code] = await Promise.all([
        Bun.readableStreamToBytes(done.stdout),
        Bun.readableStreamToBytes(done.stderr),
        done.exited,
      ]);
      replies.push({ argv: params.argv, code, stdout: new TextDecoder().decode(stdout) });
      onImageReads(replies.filter((reply) => reply.argv.some((arg) => arg.endsWith(".png"))).length);
      return { code, stdout: Buffer.from(stdout).toString("base64"), stderr: Buffer.from(stderr).toString("base64") };
    },
  };
  return { connection: connection as unknown as HcConnection, replies };
}

/** Resolves once `check` holds, checked again on every change under `host`; fails after `ms` naming `what`. */
function until(host: HTMLElement, check: () => boolean, what: string, ms = 10_000): Promise<void> {
  if (check()) return Promise.resolve();
  return new Promise((done, fail) => {
    const watch = new MutationObserver(() => {
      if (!check()) return;
      clearTimeout(timer);
      watch.disconnect();
      done();
    });
    const timer = setTimeout(() => {
      watch.disconnect();
      fail(new Error(`timed out waiting for ${what}`));
    }, ms);
    watch.observe(host, { subtree: true, childList: true, characterData: true, attributes: true });
  });
}

/** A viewer pane on `path` in a fresh host element, and the Reload button its header shows once the file is read. */
async function mountViewer(connection: HcConnection, path: string, kind: "text" | "image" | "pdf" = "text") {
  const { ViewerPane } = await import("./viewer-pane.tsx");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  root.render(
    <ToastProvider>
      <ViewerPane
        connection={connection}
        kind={kind}
        path={path}
        on={null}
        control={{ state: null, onChange: () => undefined }}
      />
    </ToastProvider>,
  );
  const reload = () => {
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="Reload"]');
    if (button === null) throw new Error("the viewer header has no Reload button");
    button.click();
  };
  /** Whether a reading or rendering line showed since the last call: a reload draws none, the old content stays up. */
  let flashed = false;
  new MutationObserver(() => {
    if (host.querySelector('[role="status"]') !== null) flashed = true;
  }).observe(host, { subtree: true, childList: true });
  const flashes = () => {
    const was = flashed;
    flashed = false;
    return was;
  };
  const idle = () => host.querySelector('button[aria-label="Reload"]')?.getAttribute("aria-busy") !== "true";
  return { host, root, reload, flashes, idle };
}

const pageText = (host: HTMLElement): string => host.querySelector(".dt-markdown")?.textContent ?? "";

test("Reload reads the file again and shows its new text in place of the old, with no reading state between", async () => {
  const path = join(home, "reload-text.md");
  writeFileSync(path, "# First draft\n");
  const { connection } = localConnection(() => undefined);
  const viewer = await mountViewer(connection, path);
  await until(viewer.host, () => pageText(viewer.host).includes("First draft"), "the first text");
  viewer.flashes();
  writeFileSync(path, "# Second draft\n");
  viewer.reload();
  await until(viewer.host, () => pageText(viewer.host).includes("Second draft"), "the new text");
  expect(viewer.flashes()).toBe(false);
  viewer.root.unmount();
});

test("a reload that finds the same bytes keeps the image it shows: no new object URL", async () => {
  const path = join(home, "same.png");
  writeFileSync(path, "png-bytes");
  const made = new Map<string, number>();
  const createObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (blob: Blob) => {
    const url = createObjectURL(blob);
    made.set(url, blob.size);
    return url;
  };
  try {
    let reads = 0;
    const { connection } = localConnection(() => (reads += 1));
    const viewer = await mountViewer(connection, path, "image");
    const src = () => viewer.host.querySelector("img")?.getAttribute("src") ?? "";
    await until(viewer.host, () => src().startsWith("blob:") && viewer.idle(), "the image");
    viewer.reload();
    await until(viewer.host, () => reads === 2 && viewer.idle(), "the same bytes read again");
    // A change after it gives the run an end that must come: any URL the same bytes made would come before it.
    writeFileSync(path, "new-png-bytes");
    viewer.reload();
    await until(viewer.host, () => made.get(src()) === "new-png-bytes".length, "the changed image");
    expect([...made.values()]).toEqual(["png-bytes".length, "new-png-bytes".length]);
    viewer.root.unmount();
  } finally {
    URL.createObjectURL = createObjectURL;
  }
});

test("a reload after the file is deleted says it is gone, and one after it grows past the limit says it is too large", async () => {
  const path = join(home, "reload-gone.md");
  writeFileSync(path, "# Here\n");
  const { connection } = localConnection(() => undefined);
  const viewer = await mountViewer(connection, path);
  await until(viewer.host, () => pageText(viewer.host).includes("Here"), "the text");
  rmSync(path);
  viewer.reload();
  await until(viewer.host, () => viewer.host.textContent?.includes("no such file or folder") === true, "the gone file");
  writeFileSync(path, "");
  truncateSync(path, 9 * 1024 * 1024);
  viewer.reload();
  await until(
    viewer.host,
    () => viewer.host.textContent?.includes("Too large to preview") === true,
    "the size refusal",
  );
  viewer.root.unmount();
});

test("a reload whose read fails says why in place of the text, with Retry", async () => {
  const path = join(home, "reload-fails.md");
  writeFileSync(path, "# Fine\n");
  const { connection: local } = localConnection(() => undefined);
  let broken = false;
  const connection = {
    ...(local as unknown as Record<string, unknown>),
    call: (method: string, params: { argv: string[] }) =>
      broken ? Promise.reject(new Error("the link to the core closed")) : local.call(method as never, params as never),
  } as unknown as HcConnection;
  const viewer = await mountViewer(connection, path);
  await until(viewer.host, () => pageText(viewer.host).includes("Fine"), "the text");
  broken = true;
  viewer.reload();
  await until(
    viewer.host,
    () => viewer.host.textContent?.includes("the link to the core closed") === true,
    "the reason",
  );
  expect([...viewer.host.querySelectorAll("button")].some((button) => button.textContent === "Retry")).toBe(true);
  viewer.root.unmount();
});

test("a read that answers after a newer one never puts the older bytes back on screen", async () => {
  const answers: ((text: string) => void)[] = [];
  let asked: (() => void) | null = null;
  const connection = {
    hello: { core: { id: "core" } },
    call: () =>
      new Promise((resolve) => {
        answers.push((text) => {
          const body = new TextEncoder().encode(text);
          const out = new Uint8Array([...new TextEncoder().encode(`regular file\t${body.length}\t0\n`), ...body]);
          resolve({ code: 0, stdout: Buffer.from(out).toString("base64"), stderr: "" });
        });
        asked?.();
      }),
  } as unknown as HcConnection;
  const reads = (count: number) =>
    new Promise<void>((done) => {
      asked = () => answers.length >= count && done();
      asked();
    });
  const viewer = await mountViewer(connection, join(home, "race.md"));
  await reads(1);
  answers[0]?.("# One\n");
  await until(viewer.host, () => pageText(viewer.host).includes("One"), "the first text");
  viewer.reload();
  await reads(2);
  viewer.reload();
  await reads(3);
  answers[2]?.("# Three\n");
  await until(viewer.host, () => pageText(viewer.host).includes("Three"), "the newest text");
  const size = () => viewer.host.querySelector('[data-slot="viewer-meta"]')?.textContent;
  expect(size()).toBe("8 B");
  // The late answer runs to its end inside act, which then commits every update it made: the older bytes (6 B) or none.
  const scope = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  scope.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    await act(async () => {
      answers[1]?.("# Two\n");
      await new Promise((drained) => setImmediate(drained));
    });
  } finally {
    scope.IS_REACT_ACT_ENVIRONMENT = false;
  }
  expect(size()).toBe("8 B");
  viewer.root.unmount();
});

/** The PDF view's pages element: a new one is a PDF opened again, as its view mounts anew. */
const pdfView = (host: HTMLElement) => host.querySelector('[data-slot="viewer-pdf"]');
const sizeShown = (host: HTMLElement) => host.querySelector('[data-slot="viewer-meta"]')?.textContent;

test("a PDF read again with the same bytes stays open as it is; new bytes open it again", async () => {
  const path = join(home, "same.pdf");
  writeFileSync(path, "%PDF-1");
  let reads = 0;
  const { connection } = localConnection(() => (reads += 1));
  const viewer = await mountViewer(connection, path, "pdf");
  await until(viewer.host, () => pdfView(viewer.host) !== null && viewer.idle(), "the PDF view");
  const first = pdfView(viewer.host);
  viewer.reload();
  // The bytes and the view they give land in one commit, the one that ends the read.
  await until(viewer.host, () => reads === 2 && viewer.idle(), "the same bytes read again");
  expect(pdfView(viewer.host)).toBe(first);
  writeFileSync(path, "%PDF-1.7 new");
  viewer.reload();
  await until(viewer.host, () => sizeShown(viewer.host) === "12 B" && viewer.idle(), "the new bytes");
  expect(pdfView(viewer.host)).not.toBe(first);
  expect(first?.isConnected).toBe(false);
  viewer.root.unmount();
});

test("Reload pressed again after each read ends opens each new PDF once, leaving only the last view", async () => {
  const path = join(home, "often.pdf");
  writeFileSync(path, "%PDF-");
  const { connection } = localConnection(() => undefined);
  const viewer = await mountViewer(connection, path, "pdf");
  await until(viewer.host, () => pdfView(viewer.host) !== null && viewer.idle(), "the PDF view");
  const views = [pdfView(viewer.host)];
  for (const at of [1, 2, 3, 4]) {
    writeFileSync(path, `%PDF-${"x".repeat(at)}`);
    viewer.reload();
    // oxlint-disable-next-line no-await-in-loop -- each read ends before the next press, so each one is a reload
    await until(viewer.host, () => sizeShown(viewer.host) === `${5 + at} B` && viewer.idle(), `read ${at}`);
    views.push(pdfView(viewer.host));
  }
  expect(new Set(views).size).toBe(5);
  expect(views.slice(0, -1).every((view) => view?.isConnected === false)).toBe(true);
  expect(viewer.host.querySelectorAll('[data-slot="viewer-pdf"]')).toHaveLength(1);
  viewer.root.unmount();
});

test("Reload pressed again and again in one moment makes one read and leaves one PDF view, for the last bytes", async () => {
  const path = join(home, "burst.pdf");
  writeFileSync(path, "%PDF-");
  let reads = 0;
  const { connection } = localConnection(() => (reads += 1));
  const viewer = await mountViewer(connection, path, "pdf");
  await until(viewer.host, () => pdfView(viewer.host) !== null && viewer.idle(), "the PDF view");
  const first = pdfView(viewer.host);
  writeFileSync(path, "%PDF-xxxx");
  // Four presses in the same moment are one change of the read to make, so one read answers them all.
  for (let press = 0; press < 4; press += 1) viewer.reload();
  await until(viewer.host, () => sizeShown(viewer.host) === "9 B" && viewer.idle(), "the last bytes");
  expect(reads).toBe(2);
  expect(viewer.host.querySelectorAll('[data-slot="viewer-pdf"]')).toHaveLength(1);
  expect(first?.isConnected).toBe(false);
  viewer.root.unmount();
});

test("a Markdown file's image outside its project shows as a missing image; one inside it still shows", async () => {
  const { ViewerPane } = await import("./viewer-pane.tsx");
  const { promise: bothRead, resolve } = Promise.withResolvers<void>();
  const { connection, replies } = localConnection((count) => count === 2 && resolve());
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const insideShown = new Promise<void>((shown) => {
    const watch = new MutationObserver(() => {
      if (host.querySelector('img[alt="inside"][src^="blob:"]') === null) return;
      watch.disconnect();
      shown();
    });
    watch.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  });
  root.render(
    <ToastProvider>
      <ViewerPane
        connection={connection}
        kind="text"
        path={join(home, "repo/docs/README.md")}
        on={null}
        control={{ state: null, setState: () => undefined } as never}
      />
    </ToastProvider>,
  );
  await Promise.all([bothRead, insideShown]);
  await new Promise((settled) => setImmediate(settled));
  const image = (alt: string) => host.querySelector(`img[alt="${alt}"]`);
  expect(image("inside")?.getAttribute("src")).toStartWith("blob:");
  expect(image("outside")).not.toBeNull();
  expect(image("outside")?.hasAttribute("src")).toBe(false);
  expect(replies.some((reply) => reply.stdout.includes("outside-bytes"))).toBe(false);
  expect(replies.some((reply) => reply.stdout.includes("inside-bytes"))).toBe(true);
  root.unmount();
});
