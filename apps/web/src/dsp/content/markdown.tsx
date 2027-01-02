import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { str } from "../props.ts";
import { isGfmTableHead, MdTable } from "./markdown-table.tsx";
import { inline } from "./inline.tsx";

const CODE_FENCE = /^```.*$/m;

const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

function Prose({ text }: { readonly text: string }): ReactNode {
  return text
    .trim()
    .split(/(^#{1,6}[ \t].*$)|\n{2,}/m)
    .flatMap((part) => (part ? [part.replace(/^\n+|\n+$/g, "")] : []))
    .filter((part) => part !== "")
    .map((block, index) => {
      const marker = /^#{1,6}(?=[ \t])/.exec(block)?.[0];
      const Heading = marker === undefined ? undefined : HEADINGS[marker.length - 1];
      const lines = block.split("\n");
      if (Heading !== undefined) {
        return (
          <Heading key={index} className="font-semibold">
            {inline(block.replace(/^#{1,6}[ \t]+/, ""))}
          </Heading>
        );
      }
      if (lines.length >= 2 && (lines[0]?.includes("|") ?? false) && isGfmTableHead(lines[0] ?? "", lines[1] ?? "")) {
        return <MdTable key={index} lines={lines} />;
      }
      if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
        return (
          <ul key={index} className="list-disc pl-5">
            {lines.map((line, at) => (
              <li key={at} className={at === lines.length - 1 ? undefined : "mb-1"}>
                {inline(line.replace(/^\s*[-*]\s+/, ""))}
              </li>
            ))}
          </ul>
        );
      }
      if (lines.every((line) => /^\s*\d+\.\s+/.test(line))) {
        return (
          <ol key={index} className="list-decimal pl-5">
            {lines.map((line, at) => (
              <li key={at} className={at === lines.length - 1 ? undefined : "mb-1"}>
                {inline(line.replace(/^\s*\d+\.\s+/, ""))}
              </li>
            ))}
          </ol>
        );
      }
      return (
        <p key={index} className="whitespace-pre-wrap break-words">
          {inline(block)}
        </p>
      );
    });
}

export function Markdown({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const parts = (str(p["text"]) ?? "").split(CODE_FENCE);
  return (
    <div data-selectable className="flex min-w-0 flex-col gap-3 leading-relaxed">
      {parts.map((part, index) =>
        index % 2 === 1 ? (
          <pre
            key={index}
            className="overflow-x-auto rounded-lg border border-border bg-muted/50 px-3 py-2 font-mono text-[12.5px] text-term-fg"
          >
            {part.replace(/^\n|\n$/g, "")}
          </pre>
        ) : (
          <Prose key={index} text={part} />
        ),
      )}
    </div>
  );
}
