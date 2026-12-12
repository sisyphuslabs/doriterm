import { File as PierreFile } from "@pierre/diffs";
import { Spinner } from "@doriface/ui";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { CODE_CLASS, CODE_OPTIONS } from "../code/code-theme.ts";
import { besideFile, isExternal, type ReadImage } from "./markdown-links.ts";
import { fenceLanguage, renderMarkdown } from "./markdown-render.ts";

const COPIED_MS = 1500;

/** Copy in a fence's header: the code to the clipboard, and a moment of "Copied" to say it went. */
function copyButton(contents: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dt-markdown-copy";
  button.textContent = "Copy";
  button.setAttribute("aria-label", "Copy code");
  const copy = async (): Promise<void> => {
    await navigator.clipboard.writeText(contents);
    button.textContent = "Copied";
    setTimeout(() => (button.textContent = "Copy"), COPIED_MS);
  };
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    void copy();
  });
  return button;
}

/** Each fenced block's code drawn by Pierre in our colours with line numbers, under Words' header naming its language. */
function highlightFences(root: HTMLElement): readonly PierreFile<undefined, undefined>[] {
  const fences = [...root.querySelectorAll<HTMLElement>('[data-markdown="code-block"]')].filter(
    (block) => block.querySelector("svg") === null,
  );
  return fences.map((block) => {
    const holder = document.createElement("div");
    holder.className = CODE_CLASS;
    const pre = block.querySelector("pre");
    const contents = (pre?.textContent ?? "").replace(/\n$/, "");
    if (pre === null) block.append(holder);
    else pre.replaceWith(holder);
    block.querySelector('[data-markdown="code-header"]')?.append(copyButton(contents));
    const view = new PierreFile<undefined, undefined>({ ...CODE_OPTIONS, disableLineNumbers: false });
    const lang = fenceLanguage(block.dataset["language"]);
    view.render({ file: { name: "snippet", contents, lang }, containerWrapper: holder });
    return view;
  });
}

/** Images beside the file, read from its machine; a web image loads as the page would. */
function loadImages(root: HTMLElement, path: string, readImage: ReadImage, shown: () => boolean): () => void {
  const urls: string[] = [];
  for (const image of root.querySelectorAll("img")) {
    const src = image.getAttribute("src");
    if (src === null || src === "" || isExternal(src)) continue;
    image.removeAttribute("src");
    const show = async (): Promise<void> => {
      const url = await readImage(besideFile(path, src));
      if (url === null) return;
      if (!shown()) return URL.revokeObjectURL(url);
      urls.push(url);
      image.src = url;
    };
    void show();
  }
  return () => urls.forEach((url) => URL.revokeObjectURL(url));
}

/** A link inside the preview never moves the app: a web or mail link opens outside it, a file link does nothing yet. */
function onLink(event: MouseEvent<HTMLDivElement>): void {
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest("a");
  if (link === null) return;
  event.preventDefault();
  const href = link.getAttribute("href") ?? "";
  if (isExternal(href)) window.open(href, "_blank", "noopener,noreferrer");
}

/** A Markdown file rendered: headings, lists, tables, links, images beside it, and code fences highlighted by Pierre. */
export default function MarkdownView({
  path,
  text,
  readImage,
}: {
  readonly path: string;
  readonly text: string;
  readonly readImage: ReadImage;
}) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setHtml(null);
    void renderMarkdown(text).then((rendered) => current && setHtml(rendered));
    return () => {
      current = false;
    };
  }, [text]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (root === null || html === null) return;
    let shown = true;
    const views = highlightFences(root);
    const release = loadImages(root, path, readImage, () => shown);
    return () => {
      shown = false;
      views.forEach((view) => view.cleanUp());
      release();
    };
  }, [html, path, readImage]);
  if (html === null)
    return (
      <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
        <Spinner /> Rendering…
      </p>
    );
  return (
    <div className="min-h-0 flex-1 overflow-auto bg-card" tabIndex={0}>
      {/* oxlint-disable-next-line react/no-danger -- Words' output: raw HTML dropped, unsafe URL schemes rejected */}
      <div ref={ref} className="dt-markdown" onClick={onLink} dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
