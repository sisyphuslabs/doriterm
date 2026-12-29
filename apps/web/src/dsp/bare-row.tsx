import type { ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { parseAnsi } from "./ansi.ts";
import { CODE_FENCE, HEADINGS, INLINE, isGfmTableHead, readableArgs, tableRowCells, type TurnRow } from "./kinds.tsx";
import { str } from "./props.ts";

const inline = (text: string): string =>
  text
    .split(INLINE)
    .map((part) =>
      part.length > 4 && part.startsWith("**") && part.endsWith("**")
        ? part.slice(2, -2)
        : part.length > 2 && part.startsWith("`") && part.endsWith("`")
          ? part.slice(1, -1)
          : part,
    )
    .join("");

function BareTable({ lines }: { readonly lines: readonly string[] }): ReactNode {
  const header = tableRowCells(lines[0] ?? "");
  return (
    <table>
      <thead>
        <tr>
          {header.map((cell, at) => (
            <th key={at}>{inline(cell)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {lines.slice(2).map((line, r) => {
          const cells = tableRowCells(line);
          return (
            <tr key={r}>
              {header.map((_, at) => (
                <td key={at}>{inline(cells[at] ?? "")}</td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** The same blocks `Prose` (kinds.tsx) draws. */
const prose = (text: string): ReactNode =>
  text
    .trim()
    .split(/(^#{1,6}[ \t].*$)|\n{2,}/m)
    .flatMap((part) => (part ? [part.replace(/^\n+|\n+$/g, "")] : []))
    .filter((part) => part !== "")
    .map((block, index) => {
      const marker = /^#{1,6}(?=[ \t])/.exec(block)?.[0];
      const Heading = marker === undefined ? undefined : HEADINGS[marker.length - 1];
      if (Heading !== undefined) return <Heading key={index}>{inline(block.replace(/^#{1,6}[ \t]+/, ""))}</Heading>;
      const lines = block.split("\n");
      if (lines.length >= 2 && (lines[0]?.includes("|") ?? false) && isGfmTableHead(lines[0] ?? "", lines[1] ?? ""))
        return <BareTable key={index} lines={lines} />;
      for (const [mark, List] of [
        [/^\s*[-*]\s+/, "ul"],
        [/^\s*\d+\.\s+/, "ol"],
      ] as const)
        if (lines.every((line) => mark.test(line)))
          return (
            <List key={index}>
              {lines.map((line, at) => (
                <li key={at}>{inline(line.replace(mark, ""))}</li>
              ))}
            </List>
          );
      return (
        <p key={index} className="whitespace-pre-wrap break-words">
          {inline(block)}
        </p>
      );
    });

function Bare({ node }: { readonly node: DspNode }): ReactNode {
  const text = str(node.p["text"]);
  if (text !== undefined)
    return node.k === "md" ? (
      <div data-selectable className="flex flex-col gap-3">
        {text
          .split(CODE_FENCE)
          .map((part, index) =>
            index % 2 === 1 ? <pre key={index}>{part.replace(/^\n|\n$/g, "")}</pre> : prose(part),
          )}
      </div>
    ) : (
      <span data-selectable className="whitespace-pre-wrap break-words">
        {text}
      </span>
    );
  const inside = node.c.map((child) => <Bare key={child.id} node={child} />);
  if (node.p["chatPart"] === "prompt")
    return (
      <div className="flex">
        <div data-selectable className="flex min-w-0 flex-col gap-1">
          {inside}
        </div>
      </div>
    );
  // A folded thought cannot be selected when it is drawn either.
  if (node.p["chatPart"] === "thought" && node.p["collapsed"] !== false) return null;
  return <div className="flex min-w-0 flex-col gap-2">{inside}</div>;
}

/** The kinds whose whole text is known here. A question, a table or a document says more than its `text`. */
const IN_MESSAGE = new Set(["col", "text", "md", "image"]);
const IN_TOOL = new Set(["tool", "col", "text", "md", "code", "ansi", "diff"]);

const only = (kinds: ReadonlySet<string>, node: DspNode): boolean =>
  kinds.has(node.k) && node.c.every((child) => only(kinds, child));

const plain = new WeakMap<TurnRow, boolean>();

/** Whether the row can be left as text: if not, it is always drawn, as find must reach all that is drawn. */
export function canBeBare(row: TurnRow): boolean {
  const known = plain.get(row);
  if (known !== undefined) return known;
  const { section } = row;
  const can =
    section.kind === "message" ? only(IN_MESSAGE, section.node) : section.nodes.every((node) => only(IN_TOOL, node));
  plain.set(row, can);
  return can;
}

function ownText({ k, p }: DspNode): string | undefined {
  const text = str(p["text"]);
  if (text === undefined) return undefined;
  if (k === "ansi")
    return parseAnsi(text)
      .map((run) => run.text)
      .join("");
  return k === "code" && p["label"] === "Input" ? readableArgs(text) : text;
}

const toolText = (node: DspNode): string =>
  [
    str(node.p["title"]) ?? str(node.p["name"]),
    str(node.p["target"]),
    str(node.p["label"]),
    ownText(node),
    ...node.c.map(toolText),
  ]
    .filter((part) => part !== undefined && part !== "")
    .join("\n");

/**
 * A row far from the screen: its text in the page, for the browser's find and select all. It has the drawn row's tags, as
 * each browser breaks the lines it copies by them, and none of its components, which is what makes a long page slow.
 */
export function BareRow({ row: { section, finished } }: { readonly row: TurnRow }): ReactNode {
  if (section.kind === "message") return <Bare node={section.node} />;
  return (
    <details open={!finished}>
      <summary className="py-1 text-sm text-muted-foreground">
        {section.nodes.length === 1 ? "1 tool call" : `${section.nodes.length} tool calls`}
      </summary>
      <div className="whitespace-pre-wrap break-words">{section.nodes.map(toolText).join("\n")}</div>
    </details>
  );
}
