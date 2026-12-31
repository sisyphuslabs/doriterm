import { cn } from "@doriface/ui";
import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { valueOf } from "./controls.ts";
import type { DspNode, DspProps } from "./document.ts";
import { useSurface, type SurfaceAccess } from "./interaction.tsx";
import { Glyph, Icon } from "./icons.tsx";
import { Message, Questions } from "./kinds-chat.tsx";
import { useAsked } from "./popover.tsx";
import { Buttons, Select, Slider, Switch } from "./kinds-controls.tsx";
import { AnsiText, DATA_RENDERERS } from "./kinds-data.tsx";
import { Doc } from "./kinds-doc.tsx";
import { Editor } from "./kinds-editor.tsx";
import { ActivityBadge, GoalBadge } from "./kinds-dock.tsx";
import { Field, Input, keyChordLabel } from "./kinds-input.tsx";
import { Empty, Scroll, Split } from "./kinds-layout.tsx";
import { Item, List, Tabs } from "./kinds-lists.tsx";
import { Elapsed, Meter, Shimmer, Skeleton } from "./kinds-motion.tsx";
import { Breadcrumb } from "./nav/breadcrumb.tsx";
import { Menu } from "./nav/menu.tsx";
import { Nav } from "./nav/nav-list.tsx";
import { Pager } from "./nav/pager.tsx";
import { Table } from "./kinds-table.tsx";
import { Checklist, Rows, Stacktrace, Suggestions } from "./kinds-work.tsx";
import { Attachments } from "./kinds-attachments.tsx";
import { SlashMenu } from "./kinds-slash-menu.tsx";
import type { DspBlob } from "./session.ts";
import { Spans, TONES } from "./spans.tsx";
import { isDisabled, nonEmpty, num, object, str, strings } from "./props.ts";

const IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);
const CODE_FENCE = /^```.*$/m;
const INLINE = /(`[^`\n]+`|\*\*[^*\n]+\*\*)/g;
const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"] as const;

const tone = (p: DspProps): string | undefined => TONES[str(p["tone"]) ?? ""];

function Children({ nodes }: { readonly nodes: readonly DspNode[] }): ReactNode {
  return nodes.map((node) => <NodeView key={node.id} node={node} />);
}

type Renderer = (props: { readonly node: DspNode }) => ReactNode;

function Chevron(): ReactNode {
  return (
    <span aria-hidden className="inline-block text-muted-foreground transition-transform group-open:rotate-90">
      ›
    </span>
  );
}

function Spinner(): ReactNode {
  return (
    <span
      aria-hidden
      className="inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent"
    />
  );
}

function useFold(node: DspNode, open: boolean): (event: SyntheticEvent<HTMLDetailsElement>) => void {
  const surface = useSurface();
  return (event) => {
    const now = event.currentTarget.open;
    if (now !== open) surface?.send({ ev: "toggle", id: node.id, collapsed: !now });
  };
}

function Prompt({ node: { c } }: { readonly node: DspNode }): ReactNode {
  return (
    <div className="flex justify-end">
      <div
        data-selectable
        className="flex min-w-0 max-w-[540px] flex-col gap-1 rounded-[18px_18px_6px_18px] bg-muted px-4 py-2.5"
      >
        <Children nodes={c} />
      </div>
    </div>
  );
}

type TurnSection =
  { readonly kind: "message"; readonly node: DspNode } | { readonly kind: "aside"; readonly nodes: readonly DspNode[] };

/**
 * A turn's own messages (the user's prompt, each of the assistant's replies, an ask-user question card) always
 * render in place; a run of tool calls between them groups into one aside, folded once the turn is no longer live.
 * Thoughts never reach here as their own turn child: they sit inside a reply's own children, not beside it.
 */
export function groupTurnChildren(children: readonly DspNode[]): readonly TurnSection[] {
  const sections: TurnSection[] = [];
  let aside: DspNode[] = [];
  const flushAside = (): void => {
    if (aside.length > 0) sections.push({ kind: "aside", nodes: aside });
    aside = [];
  };
  for (const child of children) {
    if (child.k === "tool") aside.push(child);
    else {
      flushAside();
      sections.push({ kind: "message", node: child });
    }
  }
  flushAside();
  return sections;
}

function isThought(node: DspNode | undefined): boolean {
  return node?.k === "col" && node.p["chatPart"] === "thought";
}

/** A reply's children that draw something: a message that only thought or called tools still carries an empty `md`. */
function replyParts(reply: DspNode): readonly DspNode[] {
  return reply.c.filter((child) => child.k !== "md" || (str(child.p["text"]) ?? "").trim() !== "");
}

function isReply(node: DspNode): boolean {
  return node.k === "col" && node.p["chatPart"] === "reply";
}

type SpacedSection = { readonly section: TurnSection; readonly tight: boolean };

/**
 * A turn's sections that draw something. `tight` marks one whose first row is a tool-call or thought line directly
 * below another such line: those read as consecutive lines of text, while everything else keeps the paragraph gap.
 */
export function spaceTurnSections(sections: readonly TurnSection[]): readonly SpacedSection[] {
  const spaced: SpacedSection[] = [];
  let afterStep = false;
  for (const section of sections) {
    const reply = section.kind === "message" && isReply(section.node) ? replyParts(section.node) : undefined;
    if (reply?.length === 0) continue;
    const aside = section.kind === "aside";
    spaced.push({ section, tight: afterStep && (aside || isThought(reply?.[0])) });
    afterStep = aside || isThought(reply?.at(-1));
  }
  return spaced;
}

/** One thing a turn draws: a message, or a run of tool calls. `tight` rows sit close under the line above. */
export interface TurnRow {
  readonly key: string;
  readonly section: TurnSection;
  readonly finished: boolean;
  readonly tight: boolean;
}

export const turnRows = (turn: DspNode): readonly TurnRow[] =>
  spaceTurnSections(groupTurnChildren(turn.c)).map(({ section, tight }, index) => ({
    key: section.kind === "message" ? section.node.id : `${turn.id}/aside${index}`,
    section,
    finished: turn.p["collapsed"] === true,
    tight,
  }));

export function TurnRowView({ row: { section, finished } }: { readonly row: TurnRow }): ReactNode {
  return section.kind === "message" ? (
    <NodeView node={section.node} />
  ) : (
    <TurnAside nodes={section.nodes} finished={finished} />
  );
}

function TurnAside({ nodes, finished }: { readonly nodes: readonly DspNode[]; readonly finished: boolean }): ReactNode {
  const [asked, ask] = useAsked<boolean>(finished);
  const open = asked ?? !finished;
  const label = nodes.length === 1 ? "1 tool call" : `${nodes.length} tool calls`;
  return (
    <details open={open} onToggle={(event) => ask(event.currentTarget.open)} className="group min-w-0">
      <summary className="flex min-w-0 cursor-default items-center gap-2 text-sm leading-[1.2] text-muted-foreground hover:text-foreground">
        <Chevron />
        <span className="min-w-0 truncate">{label}</span>
      </summary>
      <div className="flex min-w-0 flex-col">
        <Children nodes={nodes} />
      </div>
    </details>
  );
}

/** One user prompt and every one of the assistant's replies to it, always visible; only the tool calls between them fold. */
function Turn({ node }: { readonly node: DspNode }): ReactNode {
  const rows = turnRows(node);
  return (
    <div className="flex min-w-0 flex-col">
      {rows.map((row, index) => (
        <div key={row.key} className={cn("min-w-0 empty:hidden", index > 0 && !row.tight && "mt-5")}>
          <TurnRowView row={row} />
        </div>
      ))}
    </div>
  );
}

function Thought({ node }: { readonly node: DspNode }): ReactNode {
  const open = node.p["collapsed"] === false;
  return (
    <details
      open={open}
      onToggle={useFold(node, open)}
      className="group min-w-0 text-[13px] italic text-muted-foreground"
    >
      <summary className="flex cursor-default items-center gap-1 leading-[1.2] hover:text-foreground">
        <Chevron />
        {node.p["live"] === true ? "Thinking…" : "Thought"}
      </summary>
      <div className="mb-2 mt-1 pl-5">
        <Children nodes={node.c} />
      </div>
    </details>
  );
}

function Col({ node }: { readonly node: DspNode }): ReactNode {
  const part = str(node.p["chatPart"]);
  if (part === "prompt") return <Prompt node={node} />;
  if (part === "thought") return <Thought node={node} />;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Children nodes={part === "reply" ? replyParts(node) : node.c} />
    </div>
  );
}

function Row({ node: { c, p } }: { readonly node: DspNode }): ReactNode {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-row items-center gap-2",
        // A wrapping row moves a whole child to a new line instead of squeezing it: without shrink-0 here, a flex
        // child still shrinks before the row ever wraps, and its own text then breaks mid-word at narrow widths.
        // max-w-full bounds a single child wider than the whole row (otherwise it would overflow the viewport
        // instead of wrapping), while still letting a normal child keep its own natural width.
        p["wrap"] === true && "flex-wrap gap-y-1 [&>*]:max-w-full [&>*]:shrink-0",
      )}
    >
      <Children nodes={c} />
    </div>
  );
}

function Text({ node: { p } }: { readonly node: DspNode }): ReactNode {
  return (
    <span
      data-selectable
      className={cn("min-w-0", p["truncate"] === true ? "truncate" : "whitespace-pre-wrap break-words", tone(p))}
    >
      {str(p["text"])}
    </span>
  );
}

function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={index} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.92em]">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={index} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return part;
  });
}

const TABLE_CELL_SPLIT = /(?<!\\)\|/;

export function tableRowCells(line: string): string[] {
  const trimmed = line.trim();
  const body = trimmed.startsWith("|") ? trimmed.slice(1) : trimmed;
  const withoutTrailing = body.endsWith("|") ? body.slice(0, -1) : body;
  return withoutTrailing.split(TABLE_CELL_SPLIT).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

export function tableColumnAlign(separatorCell: string): "left" | "right" | "center" | undefined {
  const left = separatorCell.startsWith(":");
  const right = separatorCell.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return undefined;
}

export function isTableSeparatorRow(line: string): boolean {
  const cells = tableRowCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));
}

/** GFM recognizes a table only when the delimiter row has exactly as many cells as the header row. */
export function isGfmTableHead(headerLine: string, separatorLine: string): boolean {
  return isTableSeparatorRow(separatorLine) && tableRowCells(headerLine).length === tableRowCells(separatorLine).length;
}

/** A GFM table: a header row, its `| --- |` alignment row, then any number of body rows. */
function MdTable({ lines }: { readonly lines: readonly string[] }): ReactNode {
  const header = tableRowCells(lines[0] ?? "");
  const aligns = tableRowCells(lines[1] ?? "").map(tableColumnAlign);
  // GFM pads a short body row with empty cells and drops any extra cells beyond the header's own count.
  const rows = lines.slice(2).map((line) => {
    const cells = tableRowCells(line);
    return header.map((_, at) => cells[at] ?? "");
  });
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="min-w-0 border-collapse text-[13px]">
        <thead>
          <tr>
            {header.map((cell, at) => (
              <th
                key={at}
                className="border-b border-border px-3 py-1 text-left font-semibold"
                style={{ textAlign: aligns[at] }}
              >
                {inline(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className={r === rows.length - 1 ? undefined : "border-b border-border/60"}>
              {row.map((cell, at) => (
                <td key={at} className="px-3 py-1 align-top" style={{ textAlign: aligns[at] }}>
                  {inline(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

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

function Markdown({ node: { p } }: { readonly node: DspNode }): ReactNode {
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

function DocNode({ node }: { readonly node: DspNode }): ReactNode {
  return <Doc node={node} render={(text) => <Markdown node={{ ...node, p: { ...node.p, text } }} />} />;
}

function Boxed({ label, children }: { readonly label: string | undefined; readonly children: ReactNode }): ReactNode {
  return (
    <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-muted/50">
      {label === undefined ? null : (
        <div className="px-3 pt-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      )}
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-[12.5px] text-term-fg">
        {children}
      </pre>
    </div>
  );
}

const JSON_STRING = /"(?:[^"\\\p{Cc}]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/gu;

/** A tool call's arguments as JSON, but with a many-line value (a program, a patch) on its own lines, not one of `\n`s. */
export function readableArgs(json: string): string {
  return json.replace(JSON_STRING, (literal) => {
    const text = String(JSON.parse(literal));
    return text.includes("\n") ? `"${text}"` : literal;
  });
}

function Code({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  const label = str(p["label"]);
  return text === "" ? null : <Boxed label={label}>{label === "Input" ? readableArgs(text) : text}</Boxed>;
}

function Ansi({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  return text === "" ? null : (
    <Boxed label={str(p["label"])}>
      <AnsiText text={text} />
    </Boxed>
  );
}

function StepGlyph({ status }: { readonly status: string | undefined }): ReactNode {
  if (status === "pending" || status === "running") return <Spinner />;
  return status === "error" ? <span className="text-destructive">✕</span> : <span className="text-affirmative">✓</span>;
}

/** A tool call's target, giving way to its `short` form while the row is too narrow for all of it. */
function ToolTarget({ text, short }: { readonly text: string; readonly short: string | undefined }): ReactNode {
  const box = useRef<HTMLSpanElement | null>(null);
  const whole = useRef<HTMLSpanElement | null>(null);
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const row = box.current;
    const probe = whole.current;
    if (row === null || probe === null) return undefined;
    const measure = (): void => setFits(probe.getBoundingClientRect().width <= row.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [short]);
  const shortened = short !== undefined && !fits;
  return (
    <span
      ref={box}
      title={shortened ? text : undefined}
      className="relative min-w-0 flex-1 truncate text-muted-foreground"
    >
      {short === undefined ? null : (
        <span ref={whole} aria-hidden className="invisible absolute left-0 top-0 whitespace-nowrap">
          {text}
        </span>
      )}
      {shortened ? short : text}
    </span>
  );
}

function Tool({ node }: { readonly node: DspNode }): ReactNode {
  const { p, c } = node;
  const open = p["collapsed"] !== true;
  return (
    <details open={open} onToggle={useFold(node, open)} className="group min-w-0 text-[13px]">
      <summary className="flex cursor-default items-center gap-2 leading-[1.2]">
        <span className="inline-flex w-3.5 justify-center">
          <StepGlyph status={str(p["status"])} />
        </span>
        <span className="font-medium">{str(p["title"]) ?? str(p["name"])}</span>
        <ToolTarget text={str(p["target"]) ?? ""} short={str(p["targetShort"])} />
        <Chevron />
      </summary>
      <div className="mb-2 mt-1 flex flex-col gap-2 pl-6">
        <Children nodes={c} />
      </div>
    </details>
  );
}

function buttonKeyLabels(keys: unknown): readonly string[] {
  return strings(keys).map((key) => keyChordLabel([key]) ?? key);
}

/** A button's tooltip: the disabled reason, else `title`, else its label and keycaps (`Save  R`). */
export function buttonTooltip(p: DspProps, keyLabels: readonly string[]): string | undefined {
  const reason = nonEmpty(p["disabled"]);
  if (reason !== undefined) return reason;
  const title = str(p["title"]);
  if (title !== undefined) return title;
  return keyLabels.length === 0 ? undefined : `${str(p["text"]) ?? ""}  ${keyLabels.join("+")}`;
}

function Button({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const surface = useSurface();
  const text = str(p["text"]) ?? "";
  const disabled = isDisabled(p);
  const busy = p["busy"] === true;
  const inert = disabled || busy;
  const on = p["on"] === true;
  const icon = nonEmpty(p["icon"]);
  const variant = p["variant"] === "primary" ? "primary" : "default";
  const keyLabels = buttonKeyLabels(p["keys"]);
  const title = buttonTooltip(p, keyLabels);
  const actions = object(p["actions"]);
  const clickAct = str(actions?.["click"]) ?? "click";
  const dblclickAct = str(actions?.["dblclick"]);
  const ariaLabel = text !== "" ? str(p["aria"]) : (str(p["aria"]) ?? title ?? clickAct);
  return (
    <button
      type="button"
      data-variant={variant}
      disabled={inert}
      aria-disabled={disabled || undefined}
      aria-busy={busy || undefined}
      aria-pressed={on || undefined}
      aria-label={ariaLabel}
      title={title}
      onClick={(event) => {
        if (inert || surface === null) return;
        sendAction(surface, node, clickAct, event);
      }}
      onDoubleClick={(event) => {
        if (inert || surface === null || dblclickAct === undefined) return;
        sendAction(surface, node, dblclickAct, event);
      }}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium disabled:opacity-50",
        variant === "primary" ? "bg-primary text-primary-foreground" : "border border-border bg-card",
        on && (variant === "primary" ? "ring-2 ring-primary/40" : "bg-primary/15 text-primary ring-1 ring-primary/40"),
      )}
    >
      {busy ? <Spinner /> : icon === undefined ? null : <Glyph name={icon} />}
      {text}
      {keyLabels.length === 0 ? null : (
        <span
          aria-hidden="true"
          className="sf-kbd kbds inline-flex items-center gap-0.5 text-[11.5px] font-normal opacity-60"
        >
          {keyLabels.map((label, index) => (
            <kbd key={index} className="kbd">
              {label}
            </kbd>
          ))}
        </span>
      )}
    </button>
  );
}

function Control({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const type = node.p["type"];
  if (surface === null || (type !== "checkbox" && type !== "radio")) return null;
  return (
    <input
      type={type}
      name={str(node.p["name"])}
      value={valueOf(node)}
      checked={surface.checkedOf(node)}
      disabled={node.p["disabled"] === true}
      onChange={() => surface.flip(node)}
      className="size-4 accent-primary"
    />
  );
}

function El({ node }: { readonly node: DspNode }): ReactNode {
  const content = (
    <>
      {str(node.p["text"])}
      <Children nodes={node.c} />
    </>
  );
  switch (str(node.p["tag"])) {
    case "form":
      return (
        <form className="flex min-w-0 flex-col gap-2" onSubmit={(event) => event.preventDefault()}>
          {content}
        </form>
      );
    case "label":
      return <label className="flex min-w-0 items-center gap-2">{content}</label>;
    case "input":
      return <Control node={node} />;
    case "button":
      return (
        <button
          type="button"
          disabled={node.p["disabled"] === true}
          className="rounded-md border border-border bg-card px-3 py-1.5 text-[13px] font-medium disabled:opacity-50"
        >
          {content}
        </button>
      );
    case "span":
      return <span className="min-w-0 break-words">{content}</span>;
    case "p":
      return <p className="min-w-0 whitespace-pre-wrap break-words">{content}</p>;
    default:
      return <div className="flex min-w-0 flex-col gap-1">{content}</div>;
  }
}

function useObjectUrl(blob: DspBlob | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (blob === undefined || !IMAGE_TYPES.has(blob.mime)) {
      setUrl(undefined);
      return undefined;
    }
    const made = URL.createObjectURL(new Blob([blob.bytes as Uint8Array<ArrayBuffer>], { type: blob.mime }));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

function Zoomed({
  url,
  alt,
  onClose,
}: {
  readonly url: string;
  readonly alt: string;
  readonly onClose: () => void;
}): ReactNode {
  useEffect(() => {
    const close = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [onClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-6"
      onClick={onClose}
    >
      <img src={url} alt={alt} className="max-h-[92vh] max-w-[92vw] object-contain" />
    </div>
  );
}

function Image({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const id = str(p["blob"]);
  const blob = id === undefined ? undefined : surface?.blobs.get(id);
  const url = useObjectUrl(blob);
  const [zoomed, setZoomed] = useState(false);
  const alt = str(p["alt"]) ?? "";
  const ownClick = typeof p["actions"] === "object" && p["actions"] !== null && "click" in p["actions"];
  if (url === undefined) {
    const why = blob === undefined ? "The image data has not arrived" : "Not an image format this view can show";
    return (
      <div
        title={why}
        className="inline-flex max-w-full items-center gap-2 rounded-md border border-dashed border-border px-3 py-2 text-[13px] text-muted-foreground"
      >
        {alt === "" ? (blob === undefined ? "Image loading" : "Image unavailable") : alt}
      </div>
    );
  }
  return (
    <>
      <img
        src={url}
        alt={alt}
        width={num(p["w"])}
        height={num(p["h"])}
        onClick={ownClick ? undefined : () => setZoomed(true)}
        className={cn(
          "max-h-96 max-w-full rounded-md object-contain ring-1 ring-border",
          !ownClick && "cursor-zoom-in",
        )}
      />
      {zoomed ? <Zoomed url={url} alt={alt} onClose={() => setZoomed(false)} /> : null}
    </>
  );
}

function Headed({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const { p } = node;
  return (
    <>
      {p["head"] === undefined && p["meta"] === undefined && p["status"] === undefined ? null : (
        <div className="flex items-baseline gap-2 text-sm">
          {p["status"] === undefined ? null : <StepGlyph status={str(p["status"])} />}
          <span className="font-semibold">
            <Spans value={p["head"]} />
          </span>
          <span className="text-muted-foreground">
            <Spans value={p["meta"]} />
          </span>
        </div>
      )}
      {children}
    </>
  );
}

function Card({ node }: { readonly node: DspNode }): ReactNode {
  const body = (
    <div className="flex flex-col gap-2">
      <Children nodes={node.c} />
    </div>
  );
  const open = node.p["collapsed"] !== true;
  const onToggle = useFold(node, open);
  const box = cn("min-w-0 rounded-lg border border-border bg-card px-3 py-2 text-card-foreground", tone(node.p));
  if (node.p["collapsible"] !== true) {
    return (
      <section className={cn(box, "flex flex-col gap-2")}>
        <Headed node={node}>{body}</Headed>
      </section>
    );
  }
  return (
    <details open={open} onToggle={onToggle} className={cn(box, "group")}>
      <summary className="flex cursor-default items-baseline gap-2">
        <Chevron />
        <Headed node={node}>{null}</Headed>
      </summary>
      <div className="mt-2">{body}</div>
    </details>
  );
}

function Section({ node }: { readonly node: DspNode }): ReactNode {
  const open = node.p["collapsed"] !== true;
  const onToggle = useFold(node, open);
  const body = (
    <div className="flex flex-col gap-1 pl-3">
      <Children nodes={node.c} />
    </div>
  );
  if (node.p["collapsible"] !== true) {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <div className="text-sm text-muted-foreground">
          <Spans value={node.p["head"]} />
        </div>
        {body}
      </div>
    );
  }
  return (
    <details open={open} onToggle={onToggle} className="group min-w-0">
      <summary className="flex cursor-default items-center gap-1 text-sm text-muted-foreground">
        <Chevron />
        <Spans value={node.p["head"]} />
      </summary>
      {body}
    </details>
  );
}

function ListNode({ node }: { readonly node: DspNode }): ReactNode {
  return (
    <List node={node}>
      <Children nodes={node.c} />
    </List>
  );
}

function ItemNode({ node }: { readonly node: DspNode }): ReactNode {
  return (
    <Item node={node}>
      <Children nodes={node.c} />
    </Item>
  );
}

function SplitNode({ node }: { readonly node: DspNode }): ReactNode {
  return (
    <Split
      node={node}
      panes={node.c.map((pane) => (
        <NodeView key={pane.id} node={pane} />
      ))}
    />
  );
}

function ScrollNode({ node }: { readonly node: DspNode }): ReactNode {
  return (
    <Scroll node={node}>
      <Children nodes={node.c} />
    </Scroll>
  );
}

function EmptyNode({ node }: { readonly node: DspNode }): ReactNode {
  return (
    <Empty node={node}>
      <Children nodes={node.c} />
    </Empty>
  );
}

function FieldNode({ node }: { readonly node: DspNode }): ReactNode {
  return (
    <Field node={node}>
      <Children nodes={node.c} />
    </Field>
  );
}

function ButtonsNode({ node }: { readonly node: DspNode }): ReactNode {
  return <Buttons node={node}>{Children({ nodes: node.c })}</Buttons>;
}

/** A kind this view does not draw: its children still show, so nothing a program sent inside it is lost. */
function Unknown({ node: { c } }: { readonly node: DspNode }): ReactNode {
  return <Children nodes={c} />;
}

const RENDERERS = {
  col: Col,
  row: Row,
  text: Text,
  md: Markdown,
  doc: DocNode,
  code: Code,
  ansi: Ansi,
  rows: Rows,
  card: Card,
  section: Section,
  ...DATA_RENDERERS,
  table: Table,
  tabs: Tabs,
  list: ListNode,
  item: ItemNode,
  split: SplitNode,
  scroll: ScrollNode,
  empty: EmptyNode,
  shimmer: Shimmer,
  skeleton: Skeleton,
  elapsed: Elapsed,
  meter: Meter,
  icon: Icon,
  editor: Editor,
  input: Input,
  field: FieldNode,
  switch: Switch,
  slider: Slider,
  select: Select,
  buttons: ButtonsNode,
  menu: Menu,
  nav: Nav,
  breadcrumb: Breadcrumb,
  pager: Pager,
  checklist: Checklist,
  suggestions: Suggestions,
  stacktrace: Stacktrace,
  message: ({ node }) => <Message node={node} renderChild={(child) => <NodeView key={child.id} node={child} />} />,
  questions: ({ node }) => <Questions node={node} renderChild={(child) => <NodeView key={child.id} node={child} />} />,
  goal: GoalBadge,
  activity: ActivityBadge,
  slashMenu: SlashMenu,
  attachments: Attachments,
  turn: Turn,
  spinner: Spinner,
  tool: Tool,
  button: Button,
  el: El,
  image: Image,
} satisfies Record<string, Renderer>;

/** The kinds this view draws, which is what the hello reply tells a program it may send. */
export const SUPPORTED_KINDS: readonly string[] = Object.keys(RENDERERS);

function isSupported(kind: string): kind is keyof typeof RENDERERS {
  return Object.hasOwn(RENDERERS, kind);
}

const copyText = (node: DspNode): string => str(node.p["text"]) ?? node.c.map(copyText).join("\n");

function modifiers(event: MouseEvent): { mods?: string[] } {
  const held = [
    event.shiftKey && "shift",
    event.ctrlKey && "ctrl",
    event.altKey && "alt",
    event.metaKey && "meta",
  ].filter((name): name is string => typeof name === "string");
  return held.length === 0 ? {} : { mods: held };
}

/** A node with a click or double-click action: `copy` stays here, a fold is the node's own, the rest go to the program. */
function Acting({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const surface = useSurface();
  const actions = object(node.p["actions"]);
  const disabled = isDisabled(node.p);
  const run = (act: unknown, event: MouseEvent): void => {
    const name = str(act);
    if (name === undefined || surface === null) return;
    if (name === "copy") {
      sendAction(surface, node, name, event);
      return;
    }
    if (disabled) return;
    sendAction(surface, node, name, event);
  };
  return (
    <div
      className="contents [&>*]:cursor-pointer"
      onClick={(event) => run(actions?.["click"], event)}
      onDoubleClick={(event) => run(actions?.["dblclick"], event)}
    >
      {children}
    </div>
  );
}

function sendAction(surface: SurfaceAccess, node: DspNode, act: string, event: MouseEvent): void {
  if (act === "toggle") return;
  if (act === "copy") {
    void navigator.clipboard?.writeText(copyText(node));
    return;
  }
  const at = act.indexOf("=");
  surface.send({
    ev: "action",
    id: node.id,
    act: at < 0 ? act : act.slice(0, at),
    ...(at < 0 ? {} : { value: act.slice(at + 1) }),
    ...modifiers(event),
    ...surface.valuesAt(node.id),
  });
}

export const NodeView = memo(function NodeView({ node }: { readonly node: DspNode }): ReactElement {
  const Draw: Renderer = isSupported(node.k) ? RENDERERS[node.k] : Unknown;
  const actions = node.p["actions"];
  const acting =
    node.k !== "button" &&
    typeof actions === "object" &&
    actions !== null &&
    ("click" in actions || "dblclick" in actions);
  return acting ? (
    <Acting node={node}>
      <Draw node={node} />
    </Acting>
  ) : (
    <Draw node={node} />
  );
});

export { Children };
