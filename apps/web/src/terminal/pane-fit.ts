import type { WTerm } from "@wterm/react";

export type MoveSource = "window" | "divider" | "layout" | "sidebar";
type ResizeSource = "container" | "grid" | "pty" | MoveSource;

interface PaneFit {
  paneId: string;
  renderer: "webgl" | "dom";
  cols: number;
  rows: number;
  cellHeight: number;
  clientHeight: number;
  clientWidth: number;
  paddingY: number;
  devicePixelRatio: number;
  followingPty: boolean;
}

const QUIET_MS = 250;
const WARN_INTERVAL_MS = 60_000;

/** One per mounted pane. Read layout only after the resize burst and wterm's refit, outside the drag handler. */
export class PaneFitDiagnostic {
  lastResizeSource: ResizeSource | null = null;
  held = false;
  reconnectedAt: number | null = null;
  #lastWarning = -Infinity;
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #warn: (event: object) => void;

  constructor(warn: (event: object) => void = (event) => console.warn(event)) {
    this.#warn = warn;
  }

  check(fit: PaneFit, now: number): void {
    const { rows, cellHeight, clientHeight, clientWidth, paddingY } = fit;
    if (!(clientWidth > 0 && clientHeight > paddingY && rows > 0 && cellHeight > 0)) return;
    if (Math.abs(rows * cellHeight - (clientHeight - paddingY)) <= cellHeight) return;
    if (now - this.#lastWarning < WARN_INTERVAL_MS) return;
    this.#lastWarning = now;
    this.#warn({
      event: "pane-fit-mismatch",
      ...fit,
      held: this.held,
      lastResizeSource: this.lastResizeSource,
      sinceReconnectMs: this.reconnectedAt === null ? null : Math.round(now - this.reconnectedAt),
    });
  }

  schedule(wt: WTerm, source?: ResizeSource): void {
    if (source !== undefined && !this.held) this.lastResizeSource = source;
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      const el = wt.element;
      const container = el.parentElement;
      const paneId = el.closest<HTMLElement>("[data-pane]")?.dataset["pane"];
      if (!paneId || !container || !el.isConnected || container.clientHeight === 0) return;
      const rows = el.querySelectorAll(".term-row:not(.term-scrollback-row)");
      const row = rows[0];
      if (!row) return;
      const style = getComputedStyle(el);
      this.check(
        {
          paneId,
          renderer: el.querySelector(".term-gpu-active") ? "webgl" : "dom",
          cols: wt.cols,
          rows: rows.length,
          cellHeight: row.getBoundingClientRect().height,
          clientHeight: container.clientHeight,
          clientWidth: container.clientWidth,
          paddingY: Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom),
          devicePixelRatio: window.devicePixelRatio,
          followingPty: !wt.autoResize,
        },
        performance.now(),
      );
    }, QUIET_MS);
  }

  cancel(): void {
    clearTimeout(this.#timer);
  }
}
