import { useRef, useState, type ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { Popover } from "./popover.tsx";
import { records } from "./spans.tsx";
import { num, str } from "./props.ts";

/**
 * An icon button that opens a Popover with more detail on click, with an optional count chip; the dock's Goal,
 * Subagents and DAG badges are all one of these, each sent by the program as a tiny node of its own kind.
 */
function IconBadge({
  icon,
  label,
  count,
  children,
}: {
  readonly icon: string;
  readonly label: string;
  readonly count?: number | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  return (
    <>
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((value) => !value)}
        className="sf-dock-badge relative inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
      >
        <Glyph name={icon} size={14} />
        {count === undefined || count <= 0 ? null : (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium leading-none text-primary-foreground">
            {count}
          </span>
        )}
      </button>
      {open ? (
        <Popover
          anchor={{
            rect: ref.current?.getBoundingClientRect() ?? { left: 0, top: 0, right: 0, bottom: 0 },
            trigger: ref.current,
          }}
          onClose={() => setOpen(false)}
          role="dialog"
          label={label}
          className="w-72 max-w-[calc(100vw-1rem)] p-3 text-xs"
        >
          {children}
        </Popover>
      ) : null}
    </>
  );
}

/** The goal row became a badge (issue DSP backlog 2026-12-22): always visible while a goal is active, its text only on click. */
export function GoalBadge({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const text = str(p["text"]) ?? "";
  if (text === "") return null;
  return (
    <IconBadge icon="goal" label={`Goal: ${text}`}>
      <div className="whitespace-pre-wrap break-words text-foreground">{text}</div>
    </IconBadge>
  );
}

function StatusGlyph({ status }: { readonly status: string }): ReactNode {
  if (status === "error") return <Glyph name="x-circle" size={12} />;
  if (status === "done") return <Glyph name="check" size={12} />;
  return (
    <span className="inline-block size-3 animate-spin rounded-full border-2 border-current border-t-transparent" />
  );
}

/** The count of the session's own subagent tool calls still running, and their status list on click (2026-12-22 backlog). */
export function SubagentsBadge({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const count = num(p["count"]) ?? 0;
  const items = records(p["items"]);
  if (count <= 0) return null;
  return (
    <IconBadge icon="users" label={`${count} subagent${count === 1 ? "" : "s"} running`} count={count}>
      <ul className="flex flex-col gap-1.5">
        {items.map((item: Record<string, unknown>) => (
          <li key={str(item["id"]) ?? ""} className="flex min-w-0 items-center gap-1.5">
            <StatusGlyph status={str(item["status"]) ?? "running"} />
            <span className="min-w-0 truncate text-foreground">{str(item["label"]) ?? ""}</span>
          </li>
        ))}
      </ul>
    </IconBadge>
  );
}
