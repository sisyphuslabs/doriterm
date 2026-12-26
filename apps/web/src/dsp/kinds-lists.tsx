import { cn } from "@doriface/ui";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { useSurface } from "./interaction.tsx";
import { records, Spans, spansText, TONES } from "./spans.tsx";
import { str } from "./props.ts";

const ROW_PX = 28;

interface ListAccess {
  readonly id: string;
  readonly selected: string | undefined;
  readonly filter: string;
}

const ListContext = createContext<ListAccess | null>(null);

function Marked({ text, query }: { readonly text: string; readonly query: string }): ReactNode {
  const at = query === "" ? -1 : text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-sm bg-primary/30 text-inherit">{text.slice(at, at + query.length)}</mark>
      {text.slice(at + query.length)}
    </>
  );
}

function maxHeight(max: unknown): string | undefined {
  if (typeof max === "number" && max > 0) return `${max * 100}vh`;
  const lines = typeof max === "object" && max !== null ? (max as Record<string, unknown>)["lines"] : undefined;
  return typeof lines === "number" && lines > 0 ? `${lines * ROW_PX}px` : undefined;
}

export function List({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const { p } = node;
  const cap = maxHeight(p["max"]);
  const selected = str(p["selected"]);
  const filter = str(p["filter"]) ?? "";
  const listValue = useMemo(() => ({ id: node.id, selected, filter }), [node.id, selected, filter]);
  return (
    <ListContext.Provider value={listValue}>
      <div
        role="listbox"
        className={cn("flex min-w-0 flex-col", cap !== undefined && "overflow-y-auto")}
        style={cap === undefined ? undefined : { maxHeight: cap }}
      >
        {node.c.length === 0 ? (
          <p className="px-2 py-1 text-muted-foreground">
            <Spans value={p["empty"]} />
          </p>
        ) : (
          children
        )}
      </div>
    </ListContext.Provider>
  );
}

export function Item({ node, children }: { readonly node: DspNode; readonly children: ReactNode }): ReactNode {
  const surface = useSurface();
  const list = useContext(ListContext);
  const { p } = node;
  const off = p["disabled"] === true;
  const keys = Array.isArray(p["hint"]) ? p["hint"].map(String) : [];
  const label =
    list !== null && list.filter !== "" ? (
      <Marked text={spansText(p["label"])} query={list.filter} />
    ) : (
      <Spans value={p["label"]} />
    );
  const send = (ev: "select" | "activate"): void => {
    if (!off && list !== null) surface?.send({ ev, id: list.id, item: node.id });
  };
  const selected = list?.selected === node.id;
  return (
    <div
      role="option"
      aria-selected={selected}
      aria-disabled={off || undefined}
      onClick={() => send("select")}
      onDoubleClick={() => send("activate")}
      className={cn(
        "flex min-w-0 items-center gap-2 rounded-md px-2 py-1",
        off ? "opacity-50" : "cursor-pointer hover:bg-muted",
        selected && "bg-muted",
      )}
    >
      {str(p["icon"]) === undefined ? null : <Glyph name={str(p["icon"])} className={TONES[str(p["tone"]) ?? ""]} />}
      <span className="min-w-0 shrink-0 truncate">{node.c.length > 0 ? children : label}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        <Spans value={p["detail"]} />
      </span>
      <span className="max-w-[40%] truncate text-right font-mono tabular-nums">
        <Spans value={p["value"]} />
      </span>
      {keys.map((key) => (
        <kbd key={key} className="rounded border border-border px-1 font-mono text-xs text-muted-foreground">
          {key}
        </kbd>
      ))}
    </div>
  );
}

export function Tabs({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const segmented = p["variant"] === "segmented";
  return (
    <div
      role="tablist"
      className={cn(
        "flex min-w-0 text-xs",
        segmented ? "w-fit gap-0.5 rounded-lg bg-muted p-0.5" : "border-b border-border",
      )}
    >
      {records(p["items"]).map((tab, at) => {
        const id = str(tab["id"]) ?? String(at);
        const on = p["active"] === id;
        const close = str(tab["close"]);
        return (
          <div
            key={id}
            role="tab"
            aria-selected={on}
            aria-label={str(tab["aria"])}
            title={str(tab["title"])}
            onClick={() => surface?.send({ ev: "select", id: node.id, item: id })}
            className={cn(
              "flex cursor-pointer items-center gap-1.5 px-3 py-1.5",
              segmented ? "rounded-md" : "-mb-px border-b-2",
              on
                ? segmented
                  ? "bg-background font-medium"
                  : "border-primary font-medium"
                : cn("text-muted-foreground hover:text-foreground", !segmented && "border-transparent"),
            )}
          >
            {str(tab["icon"]) === undefined ? null : (
              <Glyph name={str(tab["icon"])} size={12} className={TONES[str(tab["tone"]) ?? ""]} />
            )}
            <Spans value={tab["label"]} />
            {str(tab["badge"]) === undefined ? null : (
              <span className="rounded-full bg-muted px-1.5 text-[10px]">{str(tab["badge"])}</span>
            )}
            {close === undefined ? null : (
              <button
                type="button"
                aria-label={close}
                onClick={(event) => {
                  event.stopPropagation();
                  surface?.send({ ev: "action", id: node.id, act: "close-tab", value: id });
                }}
                className="text-muted-foreground hover:text-foreground"
              >
                ×
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
