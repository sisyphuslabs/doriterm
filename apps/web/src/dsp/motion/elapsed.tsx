import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { num, str } from "../props.ts";
import { nowMs } from "./tone.ts";

export type ElapsedFormat = "short" | "clock";

export function formatElapsed(ms: number, format: ElapsedFormat): string {
  const safe = Number.isFinite(ms) ? Math.max(ms, 0) : 0;
  const seconds = Math.floor(safe / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  if (format === "clock") {
    return h === 0
      ? `${Math.floor(seconds / 60)}:${String(s).padStart(2, "0")}`
      : `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  if (seconds < 60) {
    const tenths = Math.floor(safe / 100);
    return `${Math.floor(tenths / 10)}.${tenths % 10}s`;
  }
  if (h === 0) return `${m}m ${String(s).padStart(2, "0")}s`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

const periodOf = (ms: number, format: ElapsedFormat): number => (format === "short" && ms < 60_000 ? 100 : 1000);

function dueAt(anchor: number, countdown: boolean, format: ElapsedFormat, now: number): number | null {
  const shown = countdown ? anchor - now : now - anchor;
  if (countdown && shown <= 0) return null;
  const positive = Math.max(shown, 0);
  const period = periodOf(positive, format);
  const into = positive % period;
  const wait = countdown && into > 0 ? into : period - into;
  return now + wait;
}

export function Elapsed({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const age = num(p["age"]) ?? 0;
  const stopped = num(p["stopped"]);
  const format: ElapsedFormat = p["format"] === "clock" ? "clock" : "short";
  const anchor = useMemo(() => nowMs() - age, [age]);
  const countdown = age < 0;
  const [now, setNow] = useState(nowMs);

  useEffect(() => {
    if (stopped !== undefined) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (): void => {
      const at = nowMs();
      setNow(at);
      const due = dueAt(anchor, countdown, format, at);
      if (due === null) return;
      timer = setTimeout(schedule, Math.max(0, due - nowMs()));
    };
    schedule();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [anchor, countdown, format, stopped]);

  const shown = stopped ?? (countdown ? anchor - now : now - anchor);
  return (
    <span
      role="timer"
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      className="whitespace-nowrap tabular-nums text-muted-foreground"
    >
      {formatElapsed(shown, format)}
    </span>
  );
}
