import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DspNode } from "./document.ts";
import { Glyph } from "./icons.tsx";
import { formatElapsed } from "./motion/elapsed.tsx";
import { useReducedMotion } from "./motion/reduced-motion.ts";
import { Popover } from "./popover.tsx";
import { records } from "./spans.tsx";
import { num, object, str } from "./props.ts";

/**
 * An icon button that opens a Popover with more detail on click, with an optional count chip; the dock's Goal and
 * activity badges are both one of these, each sent by the program as a tiny node of its own kind.
 */
function IconBadge({
  icon,
  label,
  count,
  pulse = false,
  children,
}: {
  readonly icon: string;
  readonly label: string;
  readonly count?: number | undefined;
  /** A slow pulse on the icon while something is going on; none under reduced motion. */
  readonly pulse?: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  const reduced = useReducedMotion();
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
        <Glyph
          name={icon}
          size={14}
          className={pulse && !reduced ? "animate-pulse motion-reduce:animate-none" : undefined}
        />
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

const SECTIONS = [
  { group: "subagents", title: "Subagents" },
  { group: "background", title: "Background" },
  { group: "monitors", title: "Monitors" },
] as const;

const KIND_ICON: Readonly<Record<string, string>> = {
  task: "users",
  bash: "terminal",
  eval: "code",
  monitor: "monitor",
};

interface ActivityRow {
  readonly id: string;
  readonly group: string;
  readonly kind: string;
  readonly label: string;
  readonly startedAt: number;
  readonly endedAt: number | undefined;
  readonly persistent: boolean;
  readonly paused: boolean;
  readonly deadline: number | undefined;
}

function activityRow(item: Record<string, unknown>): ActivityRow | undefined {
  const id = str(item["id"]);
  const startedAt = num(item["startedAt"]);
  if (id === undefined || startedAt === undefined) return undefined;
  return {
    id,
    group: str(item["group"]) ?? "",
    kind: str(item["kind"]) ?? "",
    label: str(item["label"]) ?? id,
    startedAt,
    endedAt: num(item["endedAt"]),
    persistent: item["persistent"] === true,
    paused: item["paused"] === true,
    deadline: num(item["deadline"]),
  };
}

/** A tick each second for as long as the list that reads it is on screen, so no per-second traffic reaches the program. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const clockTime = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** A monitor's standing or deadline, and whether it is paused. */
const monitorNote = (row: ActivityRow): string =>
  [
    row.persistent ? "standing" : row.deadline === undefined ? "" : `until ${clockTime(row.deadline)}`,
    row.paused ? "paused" : "",
  ]
    .filter((part) => part !== "")
    .join(" · ");

function ActivityItem({ row, now }: { readonly row: ActivityRow; readonly now: number }): ReactNode {
  const ended = row.endedAt !== undefined;
  const note = row.kind === "monitor" && !ended ? monitorNote(row) : "";
  const time = formatElapsed((row.endedAt ?? now) - row.startedAt, "clock");
  return (
    <li className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <Glyph name={KIND_ICON[row.kind]} size={12} className="text-muted-foreground" />
        <span
          className={`min-w-0 flex-1 truncate ${ended ? "text-muted-foreground" : "text-foreground"}`}
          title={row.label}
        >
          {row.label}
        </span>
        <span role="timer" className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">
          {ended ? `ended · ${time}` : time}
        </span>
      </div>
      {note === "" ? null : <div className="pl-[18px] text-[11px] text-muted-foreground">{note}</div>}
    </li>
  );
}

function ActivityList({
  rows,
  more,
}: {
  readonly rows: readonly ActivityRow[];
  readonly more: Readonly<Record<string, unknown>>;
}): ReactNode {
  const now = useNow();
  return (
    <div className="flex flex-col gap-3">
      {SECTIONS.map(({ group, title }) => {
        const own = rows.filter((row) => row.group === group);
        const extra = num(more[group]) ?? 0;
        if (own.length === 0 && extra <= 0) return null;
        return (
          <section key={group} aria-label={title} className="flex flex-col gap-1.5">
            <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
            <ul className="flex flex-col gap-1.5">
              {own.map((row) => (
                <ActivityItem key={row.id} row={row} now={now} />
              ))}
            </ul>
            {extra > 0 ? <div className="text-muted-foreground">{`+${extra} more`}</div> : null}
          </section>
        );
      })}
    </div>
  );
}

/**
 * Everything still running in the session, as one badge: its count while anything runs, and on click the subagents,
 * background work and monitors, each with how long it has run. Work that just ended is listed, neutrally, until the
 * program drops it; the program says nothing of how it went.
 */
export function ActivityBadge({ node: { p } }: { readonly node: DspNode }): ReactNode {
  const count = num(p["count"]) ?? 0;
  const rows = records(p["items"]).flatMap((item) => activityRow(item) ?? []);
  const label = count > 0 ? `Activity: ${count} running` : "Activity: nothing running";
  return (
    <IconBadge icon="layers" label={label} count={count} pulse={count > 0}>
      <ActivityList rows={rows} more={object(p["more"]) ?? {}} />
    </IconBadge>
  );
}
