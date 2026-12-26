import { cn } from "@doriface/ui";
import { useState, type ReactNode } from "react";
import { parseAnsi } from "./ansi.ts";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { records, Spans, TONES } from "./spans.tsx";
import { num, str } from "./props.ts";

type Draw = (props: { readonly node: DspNode }) => ReactNode;

const SPACERS: Readonly<Record<string, string>> = { sm: "h-2", md: "h-4", lg: "h-6" };

function Kv({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const items = records(p["items"]);
  if (p["layout"] === "inline") {
    return (
      <p className="min-w-0 break-words">
        {items.map((item, index) => (
          <span key={index} className="mr-3 whitespace-nowrap">
            <span className="text-muted-foreground">
              <Spans value={item["k"]} />
            </span>{" "}
            <Spans value={item["v"]} />
          </span>
        ))}
      </p>
    );
  }
  return (
    <dl className="grid min-w-0 grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-0.5">
      {items.map((item, index) => (
        <div key={index} className="contents">
          <dt className="whitespace-nowrap text-muted-foreground">
            <Spans value={item["k"]} />
          </dt>
          <dd className="whitespace-pre-wrap break-words">
            <Spans value={item["v"]} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Stats({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const items = records(p["items"]);
  return (
    <div className="flex flex-wrap">
      {items.map((item, index) => (
        <div
          key={index}
          title={str(item["title"])}
          className={cn(
            "flex min-w-[14ch] max-w-[280px] flex-col px-4 first:pl-0",
            index < items.length - 1 && "border-r border-border",
          )}
        >
          <span className="text-[11px] text-muted-foreground">
            <Spans value={item["label"]} />
          </span>
          <span className={cn("text-xl font-semibold", TONES[str(item["tone"]) ?? ""])}>
            <Spans value={item["value"]} />
          </span>
          {item["sub"] === undefined ? null : (
            <span className="text-[11px] text-muted-foreground">
              <Spans value={item["sub"]} />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function TreeRows({
  items,
  depth,
  opened,
  flip,
}: {
  readonly items: readonly Record<string, unknown>[];
  readonly depth: number;
  readonly opened: (item: Record<string, unknown>) => boolean;
  readonly flip: (item: Record<string, unknown>) => void;
}): ReactNode {
  return items.map((item) => {
    const children = records(item["children"]);
    const open = opened(item);
    return (
      <div key={str(item["id"])} role="treeitem" aria-expanded={children.length > 0 ? open : undefined}>
        <div className="flex items-center gap-1 py-0.5" style={{ paddingLeft: depth * 14 }}>
          <button
            type="button"
            aria-label={open ? "Collapse" : "Expand"}
            onClick={() => children.length > 0 && flip(item)}
            className={cn(
              "w-3.5 text-muted-foreground transition-transform",
              open && "rotate-90",
              children.length === 0 && "invisible",
            )}
          >
            ›
          </button>
          {str(item["icon"]) === undefined ? (
            <span className="w-3.5 shrink-0" />
          ) : (
            <Glyph name={str(item["icon"])} size={14} />
          )}
          <span className="min-w-0 truncate">
            <Spans value={item["label"]} />
          </span>
        </div>
        {open && children.length > 0 ? (
          <TreeRows items={children} depth={depth + 1} opened={opened} flip={flip} />
        ) : null}
      </div>
    );
  });
}

function Tree({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const [local, setLocal] = useState<ReadonlyMap<string, boolean>>(new Map());
  const opened = (item: Record<string, unknown>): boolean => local.get(str(item["id"]) ?? "") ?? item["open"] === true;
  const flip = (item: Record<string, unknown>): void => {
    const id = str(item["id"]) ?? "";
    const now = !opened(item);
    setLocal(new Map(local).set(id, now));
    surface?.send({ ev: "toggle", id: node.id, key: id, collapsed: !now });
  };
  return (
    <div role="tree" className="min-w-0">
      <TreeRows items={records(node.p["nodes"])} depth={0} opened={opened} flip={flip} />
    </div>
  );
}

function Badge({ node: { p } }: { readonly node: DspNode }): ReactNode {
  return (
    <span className={cn("inline-block rounded-full border border-border px-2 text-xs", TONES[str(p["tone"]) ?? ""])}>
      {str(p["text"])}
    </span>
  );
}

function Kbd({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const keys = Array.isArray(p["keys"])
    ? p["keys"].map(String)
    : str(p["keys"]) === undefined
      ? []
      : [str(p["keys"]) as string];
  return (
    <span className="inline-flex gap-1">
      {keys.map((key) => (
        <kbd key={key} className="rounded border border-border px-1 font-mono text-xs text-muted-foreground">
          {key}
        </kbd>
      ))}
    </span>
  );
}

function Progress({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const value = Math.min(Math.max(num(p["value"]) ?? 0, 0), 1);
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground" title={str(p["title"])}>
      <div className="h-1.5 flex-1 overflow-hidden rounded bg-muted">
        <div className="h-full bg-primary" style={{ width: `${value * 100}%` }} />
      </div>
      <span>{str(p["label"]) ?? `${Math.round(value * 100)}%`}</span>
    </div>
  );
}

function Diff({ node: { p } }: { readonly node: DspNode }): ReactNode {
  return (
    <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-muted/50 py-2 font-mono text-[12.5px]">
      {(str(p["text"]) ?? "").split("\n").map((line, index) => (
        <div
          key={index}
          className={cn(
            "whitespace-pre-wrap break-words px-3",
            line.startsWith("+") && !line.startsWith("+++") && "bg-diff-added",
            line.startsWith("-") && !line.startsWith("---") && "bg-diff-removed",
            line.startsWith("@@") && "text-primary",
            (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff ")) && "text-muted-foreground",
          )}
        >
          {line === "" ? " " : line}
        </div>
      ))}
    </pre>
  );
}

function Json({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const text = str(p["text"]) ?? JSON.stringify(p["value"], null, 2) ?? "";
  return (
    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-muted/50 px-3 py-2 font-mono text-[12.5px]">
      {text}
    </pre>
  );
}

export function AnsiText({ text }: { readonly text: string }): ReactNode {
  return parseAnsi(text).map((run, index) => (
    <span
      key={index}
      style={{ color: run.style.fg, backgroundColor: run.style.bg }}
      className={cn(
        run.style.bold && "font-bold",
        run.style.dim && "opacity-70",
        run.style.italic && "italic",
        run.style.underline && "underline",
      )}
    >
      {run.text}
    </span>
  ));
}

export const DATA_RENDERERS = {
  kv: Kv,
  stats: Stats,
  tree: Tree,
  badge: Badge,
  kbd: Kbd,
  progress: Progress,
  diff: Diff,
  json: Json,
  rule: () => <hr className="border-border" />,
  spacer: ({ node }) => <div className={SPACERS[str(node.p["size"]) ?? ""] ?? "h-2"} />,
} satisfies Record<string, Draw>;
