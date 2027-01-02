import { File as PierreFile } from "@pierre/diffs";
import { Spinner } from "@doriface/ui";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { CODE_CLASS, CODE_OPTIONS } from "../code/code-theme.ts";
import { besideFile, isExternal, type ReadImage } from "./markdown-links.ts";
import { fenceLanguage, renderMarkdown } from "./markdown-render.ts";

const COPIED_MS = 1500;
const CODE_HOLDER_ATTR = "data-markdown-code";

type Rendered =
  | { readonly phase: "rendering" }
  | { readonly phase: "done"; readonly html: string }
  | { readonly phase: "failed"; readonly reason: string };

/** Copy in a fence's header: the code to the clipboard, and a moment of "Copied" to say it went. */
function copyButton(contents: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dt-markdown-copy";
  button.textContent = "Copy";
  button.setAttribute("aria-label", "Copy code");
  let timer: ReturnType<typeof setTimeout> | null = null;
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(contents);
    } catch {
      return;
    }
    button.textContent = "Copied";
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      button.textContent = "Copy";
      timer = null;
    }, COPIED_MS);
  };
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    void copy();
  });
  return button;
}

/** Each fenced block's code drawn by Pierre in our colours with line numbers, under Words' header naming its language. */
function highlightFences(root: HTMLElement): () => void {
  const fences = [...root.querySelectorAll<HTMLElement>('[data-markdown="code-block"]')].filter(
    (block) => block.dataset["rawCode"] !== undefined || block.querySelector("svg") === null,
  );
  const views: PierreFile<undefined, undefined>[] = [];
  const holders: HTMLDivElement[] = [];
  const buttons: HTMLButtonElement[] = [];
  for (const block of fences) {
    const pre = block.querySelector("pre");
    const contents = block.dataset["rawCode"] ?? (pre?.textContent ?? "").replace(/\n$/, "");
    block.dataset["rawCode"] = contents;

    for (const previous of block.querySelectorAll(`[${CODE_HOLDER_ATTR}]`)) previous.remove();
    const header = block.querySelector('[data-markdown="code-header"]');
    if (header !== null) {
      for (const previous of header.querySelectorAll(".dt-markdown-copy")) previous.remove();
    }

    const holder = document.createElement("div");
    holder.className = CODE_CLASS;
    holder.setAttribute(CODE_HOLDER_ATTR, "");
    if (pre === null) block.append(holder);
    else pre.replaceWith(holder);
    holders.push(holder);

    if (header !== null) {
      const button = copyButton(contents);
      header.append(button);
      buttons.push(button);
    }

    const view = new PierreFile<undefined, undefined>({ ...CODE_OPTIONS, disableLineNumbers: false });
    const lang = fenceLanguage(block.dataset["language"]);
    view.render({ file: { name: "snippet", contents, lang }, containerWrapper: holder });
    views.push(view);
  }
  return () => {
    views.forEach((view) => view.cleanUp());
    holders.forEach((holder) => holder.remove());
    buttons.forEach((button) => button.remove());
  };
}

function showImage(image: HTMLImageElement, blob: Blob): () => void {
  const url = URL.createObjectURL(blob);
  image.src = url;
  return () => {
    if (image.getAttribute("src") === url) image.removeAttribute("src");
    URL.revokeObjectURL(url);
  };
}

/** Images beside the file, read from its machine; a web image loads as the page would. */
function loadImages(root: HTMLElement, path: string, readImage: ReadImage): () => void {
  const releases: (() => void)[] = [];
  let shown = true;
  for (const image of root.querySelectorAll("img")) {
    let src = image.dataset["markdownSrc"];
    if (src === undefined) {
      const initial = image.getAttribute("src");
      if (initial === null || initial === "" || isExternal(initial)) continue;
      src = initial;
      image.dataset["markdownSrc"] = src;
    }
    image.removeAttribute("src");
    const file = besideFile(path, src);
    if (file === null) continue;
    const show = async (): Promise<void> => {
      let blob: Blob | null;
      try {
        blob = await readImage(file);
      } catch (error) {
        if (shown) image.title = error instanceof Error ? error.message : "Image unavailable";
        return;
      }
      if (shown && blob !== null) releases.push(showImage(image, blob));
    };
    void show();
  }
  return () => {
    shown = false;
    releases.forEach((release) => release());
  };
}

/** A link inside the preview never moves the app: a web or mail link opens outside it, a file link does nothing yet. */
function onLink(event: MouseEvent): void {
  event.preventDefault();
  const link = event.currentTarget;
  if (!(link instanceof Element)) return;
  const href = link.getAttribute("href") ?? "";
  if (isExternal(href)) window.open(href, "_blank", "noopener,noreferrer");
}

/** A Markdown file rendered: headings, lists, tables, links, images beside it, and code fences highlighted by Pierre. */
export default function MarkdownView({
  path,
  text,
  readImage,
  fullWidth = false,
  render = renderMarkdown,
}: {
  readonly path: string;
  readonly text: string;
  readonly readImage: ReadImage;
  /** Across the pane instead of the reading measure. */
  readonly fullWidth?: boolean;
  /** Custom Markdown-to-HTML renderer, used in tests to exercise render failures without module mocks. */
  readonly render?: (text: string) => Promise<string>;
}) {
  // New text (a reload) keeps the page it replaces on screen, at its scroll, until it is rendered.
  const [rendered, setRendered] = useState<Rendered>({ phase: "rendering" });
  const read = useEffectEvent(readImage);
  useEffect(() => {
    let current = true;
    // An error is about the text it came from, not about the new one.
    setRendered((before) => (before.phase === "failed" ? { phase: "rendering" } : before));
    const run = async () => {
      const renderedHtml = await render(text);
      if (current) setRendered({ phase: "done", html: renderedHtml });
    };
    run().catch((error: unknown) => {
      if (current) {
        setRendered({ phase: "failed", reason: error instanceof Error ? error.message : String(error) });
      }
    });
    return () => {
      current = false;
    };
  }, [text, render]);
  const html = rendered.phase === "done" ? rendered.html : null;
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (html === null) return;
    const links = ref.current?.querySelectorAll("a");
    links?.forEach((link) => link.addEventListener("click", onLink));
    return () => links?.forEach((link) => link.removeEventListener("click", onLink));
  }, [html]);
  useEffect(() => {
    const root = ref.current;
    if (root === null || html === null) return;
    return highlightFences(root);
  }, [html]);
  useEffect(() => {
    const root = ref.current;
    if (root === null || html === null) return;
    return loadImages(root, path, (file) => read(file));
  }, [html, path]);
  if (rendered.phase === "rendering")
    return (
      <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
        <Spinner /> Rendering…
      </p>
    );
  if (rendered.phase === "failed")
    return (
      <p role="alert" className="p-4 text-sm text-muted-foreground">
        This Markdown file could not be rendered: {rendered.reason}
      </p>
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-card" tabIndex={0}>
      {/* oxlint-disable-next-line react/no-danger -- Words' output: raw HTML dropped, unsafe URL schemes rejected */}
      <div
        ref={ref}
        className="dt-markdown"
        data-full-width={fullWidth ? "" : undefined}
        dangerouslySetInnerHTML={{ __html: rendered.html }}
      />
    </div>
  );
}
