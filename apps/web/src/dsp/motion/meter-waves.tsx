import { cn } from "@doriface/ui";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { nowMs } from "./tone.ts";
import type { MeterSize } from "./meter-parts.ts";

export function WaveBars({
  size,
  level,
  reduced,
  colorClass,
}: {
  readonly size: MeterSize;
  readonly level: number;
  readonly reduced: boolean;
  readonly colorClass: string;
}): ReactNode {
  const height = size === "lg" ? 44 : size === "md" ? 28 : 16;
  const barWidth = size === "lg" ? 3 : 2;
  const pitch = barWidth * 2;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const easeRef = useRef({ from: reduced ? level : 0, since: nowMs(), target: reduced ? level : 0 });
  const [, setFrame] = useState(0);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (host === null) return undefined;
    const update = (): void => setWidth(host.clientWidth);
    update();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(update);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const at = nowMs();
    if (reduced) {
      easeRef.current = { from: level, since: at, target: level };
    } else {
      const ease = easeRef.current;
      const current = ease.target + (ease.from - ease.target) * Math.exp(-Math.max(0, at - ease.since) / 90);
      easeRef.current = { from: current, since: at, target: level };
    }
    setFrame((frame) => frame + 1);
  }, [level, reduced]);

  useEffect(() => {
    if (reduced) return undefined;
    let raf = 0;
    let last = 0;
    const tick = (time: number): void => {
      const ease = easeRef.current;
      const at = nowMs();
      const drawn = ease.target + (ease.from - ease.target) * Math.exp(-Math.max(0, at - ease.since) / 90);
      if (time - last >= 32) {
        last = time;
        setFrame((frame) => frame + 1);
      }
      if (ease.target > 0 || drawn > 0.002) {
        raf = requestAnimationFrame(tick);
      } else {
        setFrame((frame) => frame + 1);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [reduced, level]);

  const bars = width <= 0 ? 0 : Math.max(0, Math.floor((width - 1 + barWidth) / pitch));
  const at = nowMs();
  const ease = easeRef.current;
  const drawn = reduced
    ? level
    : ease.target + (ease.from - ease.target) * Math.exp(-Math.max(0, at - ease.since) / 90);
  const time = reduced ? 0 : at / 80;
  const used = bars * pitch - barWidth;
  const start = (width - used) / 2;
  const items: ReactNode[] = [];
  for (let i = 0; i < bars; i += 1) {
    const along = (i + 0.5) / bars;
    const carrier = 0.5 + 0.5 * Math.sin(time * 0.43 + i * 0.71);
    const shimmer = 0.5 + 0.5 * Math.sin(time * 0.19 - i * 1.17);
    const swing = carrier * 0.5 + shimmer * 0.2 + 0.3;
    const envelope = 0.65 * Math.sin(Math.PI * along) + 0.35;
    const barHeight = Math.max(drawn * envelope * swing * height, barWidth);
    items.push(
      <span
        key={i}
        style={{
          position: "absolute",
          left: start + i * pitch,
          top: (height - barHeight) / 2,
          width: barWidth,
          height: barHeight,
          borderRadius: 999,
          backgroundColor: "currentColor",
          opacity: 0.45 + 0.55 * envelope,
        }}
      />,
    );
  }

  return (
    <div ref={hostRef} aria-hidden="true" className={cn("relative min-w-10 flex-1", colorClass)} style={{ height }}>
      {items}
    </div>
  );
}
