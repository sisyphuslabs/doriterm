import type { ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { useSurfacePaneFocused, useSurfacePreedit } from "./interaction.tsx";
import { clampOffset } from "./input/input-props.ts";
import { str } from "./props.ts";

const GRAPHEME = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const GRAPHEME_WINDOW = 16;

export interface EditorSegments {
  readonly before: string;
  readonly cursor: string;
  readonly preedit: string;
  readonly after: string;
  readonly showPlaceholder: boolean;
  readonly newlineAfterCursor: boolean;
}

function nextGrapheme(text: string, at: number): string {
  if (at >= text.length) return "";
  if (text.charCodeAt(at) === 10) return "\n";
  const slice = text.slice(at, at + GRAPHEME_WINDOW);
  for (const segment of GRAPHEME.segment(slice)) return segment.segment;
  return text.slice(at, at + 1);
}

export function editorSegments(
  text: string,
  rawCursor: unknown,
  preedit: string,
  focused: boolean,
  hasPlaceholder: boolean,
): EditorSegments {
  const at = clampOffset(rawCursor, text);
  if (focused && preedit !== "") {
    return {
      before: text.slice(0, at),
      cursor: "",
      preedit,
      after: text.slice(at),
      showPlaceholder: false,
      newlineAfterCursor: false,
    };
  }
  if (text === "" && hasPlaceholder) {
    return {
      before: "",
      cursor: focused ? " " : "",
      preedit: "",
      after: "",
      showPlaceholder: true,
      newlineAfterCursor: false,
    };
  }
  if (!focused) {
    return {
      before: text,
      cursor: "",
      preedit: "",
      after: "",
      showPlaceholder: false,
      newlineAfterCursor: false,
    };
  }
  const under = nextGrapheme(text, at);
  const newline = under === "\n";
  return {
    before: text.slice(0, at),
    cursor: under === "" || newline ? " " : under,
    preedit: "",
    after: text.slice(at + under.length),
    showPlaceholder: false,
    newlineAfterCursor: newline,
  };
}

export function Editor({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  const placeholder = str(p["placeholder"]);
  const paneFocused = useSurfacePaneFocused();
  const focused = p["focused"] !== false && paneFocused;
  const preedit = useSurfacePreedit();
  const segments = editorSegments(text, p["cursor"], preedit, focused, placeholder !== undefined);
  return (
    <div
      className="min-h-6 whitespace-pre-wrap break-words rounded-2xl border border-border bg-card px-4 py-3 font-mono"
      role="textbox"
      aria-multiline="true"
    >
      {segments.before}
      {segments.preedit !== "" ? (
        <span data-dsp-preedit="" className="bg-muted text-foreground underline decoration-1 underline-offset-2">
          {segments.preedit}
        </span>
      ) : null}
      {segments.cursor !== "" ? (
        <span data-dsp-cursor="" className="relative inline-block">
          {segments.cursor}
        </span>
      ) : null}
      {segments.showPlaceholder && placeholder !== undefined ? (
        <span className="text-muted-foreground">{placeholder}</span>
      ) : null}
      {segments.newlineAfterCursor ? "\n" : ""}
      {segments.after}
    </div>
  );
}
