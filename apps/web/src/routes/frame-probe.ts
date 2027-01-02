export const CANVAS_W = 320;
export const CANVAS_H = 72;

/** Each canvas probe runs alone for three seconds so WebKit's main thread and worker do not starve each other. */
const PHASE_MS = 3000;

/** Packs two-axis scroll coordinates into one finite integer key with 0.001 px resolution. */
export function packScrollPosition(x: number, y: number): number {
  return Math.round(y * 1000) * 10_000_000 + Math.round(x * 1000);
}

/** Runs the main-thread requestAnimationFrame bar probe and reports frames per second once a second. */
export function startMainCanvasProbe(canvas: HTMLCanvasElement, onRate: (fps: number) => void): () => void {
  const context = canvas.getContext("2d");
  let barX = 0;
  let windowStart: number | null = null;
  let frames = 0;
  let rafId = 0;

  const tick = (now: number): void => {
    if (context !== null) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#34d399";
      context.fillRect(barX, 0, 16, canvas.height);
      barX = (barX + 4) % Math.max(1, canvas.width);
    }
    if (windowStart === null) {
      windowStart = now;
    } else if (now - windowStart >= 1000) {
      onRate(Math.round(((frames + 1) * 1000) / (now - windowStart)));
      windowStart = now;
      frames = 0;
    } else {
      frames += 1;
    }
    rafId = window.requestAnimationFrame(tick);
  };

  rafId = window.requestAnimationFrame(tick);
  return () => window.cancelAnimationFrame(rafId);
}

/** Each phase owns one probe and its timer. A restart cancels both without starting the next phase. */
export function runPhase(stop: () => void, after: () => void): () => void {
  let running = true;
  const timer = window.setTimeout(() => {
    running = false;
    stop();
    after();
  }, PHASE_MS);
  return () => {
    if (!running) return;
    window.clearTimeout(timer);
    stop();
  };
}
