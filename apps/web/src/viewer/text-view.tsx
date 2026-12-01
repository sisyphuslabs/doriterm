import { Button, Spinner } from "@doriface/ui";
import { type ReactNode, Suspense, lazy, useMemo, useState } from "react";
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

/**
 * A text file highlighted by Pierre with numbered lines (mockup 01); a Markdown file opens rendered, with Source
 * beside Preview in the header for its highlighted text. Both load with the viewer, never at app start.
 */
export function TextView({
  path,
  data,
  readImage,
  header,
}: {
  readonly path: string;
  readonly data: Uint8Array;
  readonly readImage: ReadImage;
  readonly header: (controls: ReactNode) => ReactNode;
}) {
  const text = useMemo(() => new TextDecoder().decode(data), [data]);
  const markdown = isMarkdown(path);
  const [source, setSource] = useState(false);
  const rendered = markdown && !source;
  return (
    <>
      {header(markdown ? <SourceToggle source={source} onSource={setSource} /> : null)}
      <div data-slot={rendered ? "viewer-markdown" : "viewer-text"} className="flex min-h-0 flex-1 flex-col">
        <Suspense fallback={<Loading path={path} />}>
          {rendered ? (
            <LazyMarkdownView path={path} text={text} readImage={readImage} />
          ) : (
            <LazyCodeFile name={fileName(path)} text={text} />
          )}
        </Suspense>
      </div>
    </>
  );
}
