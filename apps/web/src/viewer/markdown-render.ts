import { EXTENSION_TO_FILE_FORMAT, type SupportedLanguages } from "@pierre/diffs";

/**
 * Markdown as HTML through Pierre's Words (CommonMark and GFM, math as SVG). Its HTML renderer drops raw HTML and any
 * link or image whose scheme is not a safe one (javascript:, vbscript:, data:), so the file's text can never run in the
 * app. Words loads on first use, apart from the viewer, so it is fetched only when a Markdown file opens.
 */
export async function renderMarkdown(text: string): Promise<string> {
  const { createHtmlRenderer } = await import("@pierre/words/html");
  const mermaid = MERMAID_FENCE.test(text) ? await mermaidPlugin() : undefined;
  const renderer = createHtmlRenderer({
    controls: false,
    lineNumbers: false,
    math: true,
    ...(mermaid === undefined ? {} : { plugins: { mermaid } }),
  });
  try {
    return renderer.render(text, false).html;
  } finally {
    renderer.dispose();
  }
}

const MERMAID_FENCE = /^\s{0,3}(```|~~~)\s*mermaid\b/im;

/**
 * Mermaid diagrams drawn by Pele through Words' plugin, as SVG coloured by `--pele-*` (set from our tokens in
 * markdown.css). Pele escapes diagram text and filters links and styles. It loads only for a file with a mermaid fence.
 */
async function mermaidPlugin() {
  const [{ render }, { createMermaidPlugin }] = await Promise.all([import("pele"), import("@pierre/words/mermaid")]);
  return createMermaidPlugin({ render });
}

const LANGUAGES = new Map<string, SupportedLanguages>(
  Object.values(EXTENSION_TO_FILE_FORMAT).flatMap((language) => (language === undefined ? [] : [[language, language]])),
);

/** A fence's language (`ts`, `typescript`, `sh`) as Pierre names it; text when Pierre has no grammar for it. */
export function fenceLanguage(fence: string | undefined): SupportedLanguages {
  const word = (fence ?? "").toLowerCase();
  return EXTENSION_TO_FILE_FORMAT[word] ?? LANGUAGES.get(word) ?? "text";
}
