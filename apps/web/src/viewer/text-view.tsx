import type { ViewerState } from "@doriface/protocol/panels";
import { Button, Spinner } from "@doriface/ui";
import { type ReactNode, Suspense, lazy, useEffect, useMemo, useState } from "react";
import { LazyCodeFile } from "../code/lazy.tsx";
import { isMarkdown, type ReadImage } from "./markdown-links.ts";
import { fileName } from "./viewer-kind.ts";

const LazyMarkdownView = lazy(() => import("./markdown-view.tsx"));

function Loading({ path }: { readonly path: string }) {
  return (
    <p role="status" className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
      <Spinner /> Opening {fileName(path)}…
    </p>
  );
}

function SourceToggle({ source, onSource }: { readonly source: boolean; readonly onSource: (on: boolean) => void }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={!source}
        className="aria-pressed:bg-selected aria-pressed:text-foreground"
        onClick={() => onSource(false)}
      >
        Preview
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={source}
        className="aria-pressed:bg-selected aria-pressed:text-foreground"
        onClick={() => onSource(true)}
      >
        Source
      </Button>
    </span>
  );
}

/** The line the pane's props point at (`scroll: { line }`), from 1; a pixel scroll is not a line. */
export const lineOf = (state: ViewerState | null): number | undefined =>
  state?.scroll !== undefined && "line" in state.scroll ? state.scroll.line : undefined;

/**
 * A text file highlighted by Pierre with numbered lines (mockup 01); a Markdown file opens rendered, with Source
 * beside Preview in the header for its highlighted text. Both load with the viewer, never at app start. The pane's
 * props steer it after it opens (#3195): `scroll.line` brings a line into view and marks it, `wrap` wraps long lines,
 * `find` marks matches; a Markdown file shows its source for a line or a find, since the preview has no lines.
 */
export function TextView({
  path,
  data,
  state,
  readImage,
  header,
}: {
  readonly path: string;
  readonly data: Uint8Array;
  readonly state: ViewerState | null;
  readonly readImage: ReadImage;
  readonly header: (controls: ReactNode) => ReactNode;
}) {
  const text = useMemo(() => new TextDecoder().decode(data), [data]);
  const markdown = isMarkdown(path);
  const line = lineOf(state);
  const find = state?.find;
  const [source, setSource] = useState(false);
  useEffect(() => {
    if (line !== undefined || (find ?? "") !== "") setSource(true);
  }, [line, find]);
  const rendered = markdown && !source;
  return (
    <>
      {header(markdown ? <SourceToggle source={source} onSource={setSource} /> : null)}
      <div data-slot={rendered ? "viewer-markdown" : "viewer-text"} className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<Loading path={path} />}>
          {rendered ? (
            <LazyMarkdownView path={path} text={text} readImage={readImage} />
          ) : (
            <LazyCodeFile
              name={fileName(path)}
              text={text}
              wrap={state?.wrap ?? false}
              {...(line === undefined ? {} : { line })}
              {...(find === undefined ? {} : { find })}
            />
          )}
        </Suspense>
      </div>
    </>
  );
}
