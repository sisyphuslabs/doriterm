import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import MarkdownView from "./markdown-view.tsx";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const SAMPLE_MARKDOWN = "# Title\n\n```ts\nconst answer = 42;\n```\n\n![diagram](./img/diagram.png)\n";

function installBlobTracker() {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const live = new Set<string>();
  const created: string[] = [];
  const revoked: string[] = [];
  let seq = 0;
  URL.createObjectURL = () => {
    seq += 1;
    const url = `blob:test-${seq}`;
    live.add(url);
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => {
    live.delete(url);
    revoked.push(url);
  };
  return {
    live,
    created,
    revoked,
    restore() {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    },
  };
}

function installClipboardCapture() {
  const copied: string[] = [];
  const original = navigator.clipboard;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      async writeText(text: string) {
        copied.push(text);
      },
    },
  });
  return {
    copied,
    restore() {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: original });
    },
  };
}

function waitForSelector(root: HTMLElement, selector: string): Promise<Element> {
  const existing = root.querySelector(selector);
  if (existing !== null) return Promise.resolve(existing);
  return new Promise((resolve) => {
    const observer = new MutationObserver(() => {
      const found = root.querySelector(selector);
      if (found === null) return;
      observer.disconnect();
      resolve(found);
    });
    observer.observe(root, { subtree: true, childList: true, attributes: true });
  });
}

test("MarkdownView preserves code blocks, single Copy button, and local images when readImage identity changes on reconnect", async () => {
  const blobs = installBlobTracker();
  const clipboard = installClipboardCapture();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const imageReads: string[] = [];
  const makeReader = () => async (file: string) => {
    imageReads.push(file);
    return new Blob(["png-bytes"], { type: "image/png" });
  };

  try {
    await act(async () => {
      root.render(<MarkdownView path="/repo/docs/README.md" text={SAMPLE_MARKDOWN} readImage={makeReader()} />);
    });
    await waitForSelector(container, 'img[src^="blob:"]');
    await waitForSelector(container, ".dt-markdown-copy");

    const initialSrc = container.querySelector("img")?.getAttribute("src");
    expect(initialSrc).toBe("blob:test-1");
    expect(blobs.live.has("blob:test-1")).toBe(true);
    expect(imageReads).toEqual(["/repo/docs/img/diagram.png"]);
    expect(container.querySelectorAll(".dt-markdown-copy")).toHaveLength(1);
    expect(container.querySelectorAll("[data-markdown-code]")).toHaveLength(1);

    // Reconnect gives MarkdownView a fresh readImage callback identity.
    await act(async () => {
      root.render(<MarkdownView path="/repo/docs/README.md" text={SAMPLE_MARKDOWN} readImage={makeReader()} />);
    });

    // Neither code blocks nor loaded local images are torn down on reconnect.
    expect(imageReads).toEqual(["/repo/docs/img/diagram.png"]);
    expect(blobs.revoked).toEqual([]);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:test-1");
    expect(container.querySelectorAll(".dt-markdown-copy")).toHaveLength(1);
    expect(container.querySelectorAll("[data-markdown-code]")).toHaveLength(1);

    const copyBtn = container.querySelector<HTMLButtonElement>(".dt-markdown-copy");
    if (copyBtn === null) throw new Error("copy button missing");
    await act(async () => copyBtn.click());
    expect(clipboard.copied).toEqual(["const answer = 42;"]);
  } finally {
    await act(async () => root.unmount());
    blobs.restore();
    clipboard.restore();
    container.remove();
  }
});

test("MarkdownView is idempotent under React StrictMode and preserves raw code and local images on path change", async () => {
  const blobs = installBlobTracker();
  const clipboard = installClipboardCapture();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const imageReads: string[] = [];
  const readImage = async (file: string) => {
    imageReads.push(file);
    return new Blob(["png-bytes"], { type: "image/png" });
  };

  try {
    await act(async () => {
      root.render(
        <StrictMode>
          <MarkdownView path="/repo/a/README.md" text={SAMPLE_MARKDOWN} readImage={readImage} />
        </StrictMode>,
      );
    });
    await waitForSelector(container, 'img[src^="blob:"]');
    await waitForSelector(container, ".dt-markdown-copy");

    // StrictMode runs effects twice: still exactly one holder, one Copy button, and intact raw code + live image.
    const block = container.querySelector<HTMLElement>('[data-markdown="code-block"]');
    const img = container.querySelector("img");
    expect(block?.dataset["rawCode"]).toBe("const answer = 42;");
    expect(container.querySelectorAll(".dt-markdown-copy")).toHaveLength(1);
    expect(container.querySelectorAll("[data-markdown-code]")).toHaveLength(1);
    expect(img?.dataset["markdownSrc"]).toBe("./img/diagram.png");
    const liveSrc = img?.getAttribute("src") ?? "";
    expect(liveSrc).toStartWith("blob:");
    expect(blobs.live.has(liveSrc)).toBe(true);

    const copyBtn = container.querySelector<HTMLButtonElement>(".dt-markdown-copy");
    if (copyBtn === null) throw new Error("copy button missing");
    await act(async () => copyBtn.click());
    expect(clipboard.copied).toEqual(["const answer = 42;"]);

    // Changing path re-runs loadImages using preserved data-markdown-src without breaking the image.
    await act(async () => {
      root.render(
        <StrictMode>
          <MarkdownView path="/repo/b/README.md" text={SAMPLE_MARKDOWN} readImage={readImage} />
        </StrictMode>,
      );
    });
    await waitForSelector(container, 'img[src^="blob:"]');
    const reloadedSrc = container.querySelector("img")?.getAttribute("src") ?? "";
    expect(reloadedSrc).toStartWith("blob:");
    expect(reloadedSrc).not.toBe(liveSrc);
    expect(blobs.live.has(reloadedSrc)).toBe(true);
    expect(imageReads).toContain("/repo/b/img/diagram.png");
  } finally {
    await act(async () => root.unmount());
    blobs.restore();
    clipboard.restore();
    container.remove();
  }
});

const failRender = (): Promise<string> => Promise.reject(new Error("markdown renderer exploded"));

test("MarkdownView shows an error instead of hanging on Rendering when renderMarkdown rejects", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        <MarkdownView path="/repo/README.md" text="# Broken" readImage={async () => null} render={failRender} />,
      );
    });
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("This Markdown file could not be rendered: markdown renderer exploded");
    expect(container.querySelector('[role="status"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

const noImage = async (): Promise<null> => null;

test("MarkdownView drops an error as soon as new text is rendered, and keeps a page it has until the next one is ready", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const gates = new Map<string, PromiseWithResolvers<string>>();
  const gate = (text: string): PromiseWithResolvers<string> => {
    const made = gates.get(text) ?? Promise.withResolvers<string>();
    gates.set(text, made);
    return made;
  };
  const render = (text: string): Promise<string> => gate(text).promise;
  const show = (text: string) =>
    act(async () =>
      root.render(<MarkdownView path="/repo/README.md" text={text} readImage={noImage} render={render} />),
    );
  try {
    await show("one");
    await act(async () => gate("one").reject(new Error("no")));
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    await show("two");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('[role="status"]')).not.toBeNull();
    await act(async () => gate("two").resolve("<p>second</p>"));
    expect(container.textContent).toContain("second");

    await show("three");
    expect(container.textContent).toContain("second");
    expect(container.querySelector('[role="status"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
