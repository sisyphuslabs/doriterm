import { Button } from "@doriface/ui";
import type { ViewerZoom } from "@doriface/protocol/panels";
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  type WheelEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ViewerControl } from "./viewer-control.ts";
import { ViewerHeader } from "./viewer-header.tsx";
import { fileName, formatSize } from "./viewer-kind.ts";
import { clampZoom, effectiveFactor, fitFactor, percent, rotate, type Size, stepZoom } from "./viewer-zoom.ts";

function useBoxSize(): [RefObject<HTMLDivElement | null>, Size] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size];
}

const WHEEL_SETTLE_MS = 200;
const isCommand = (event: KeyboardEvent) => event.metaKey || event.ctrlKey;

/**
 * An image at fit or a chosen zoom, turned in quarter turns, driven by header, keys, wheel and pinch (screen 5).
 * Zoom and rotation live in the pane's props; a pinch or wheel draws a live zoom and writes it once when it settles,
 * so a gesture is one layout change, not one per frame.
 */
export function ImageView({
  path,
  where,
  url,
  size,
  control,
}: {
  readonly path: string;
  readonly where: string;
  readonly url: string;
  readonly size: number;
  readonly control: ViewerControl;
}) {
  const [box, boxSize] = useBoxSize();
  const [natural, setNatural] = useState<Size | null>(null);
  const [live, setLive] = useState<number | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchFrom = useRef<number | null>(null);
  const wheelEnd = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (wheelEnd.current !== null) clearTimeout(wheelEnd.current);
    },
    [],
  );
  const stored: ViewerZoom = control.state?.zoom ?? "fit";
  const rotation = control.state?.rotate ?? 0;
  const fit =
    natural === null ? 1 : fitFactor(natural, { width: boxSize.width - 32, height: boxSize.height - 32 }, rotation);
  const factor = live ?? effectiveFactor(stored, fit);
  const meta = [natural === null ? null : `${natural.width} × ${natural.height}`, formatSize(size)]
    .filter((part) => part !== null)
    .join(" · ");
  const setZoom = (zoom: ViewerZoom) => {
    setLive(null);
    control.onChange({ zoom });
  };
  const commitLive = (value: number) => {
    setLive(null);
    control.onChange({ zoom: value });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isCommand(event)) return;
    const action: Record<string, () => void> = {
      "=": () => setZoom(stepZoom(factor, 1)),
      "+": () => setZoom(stepZoom(factor, 1)),
      "-": () => setZoom(stepZoom(factor, -1)),
      "0": () => setZoom("actual"),
      "9": () => setZoom("fit"),
      r: () => control.onChange({ rotate: rotate(rotation, 1) }),
      l: () => control.onChange({ rotate: rotate(rotation, -1) }),
    };
    const run = action[event.key.toLowerCase()];
    if (run === undefined) return;
    event.preventDefault();
    run();
  };
  const onWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    const next = clampZoom(factor * Math.exp(-event.deltaY / 100));
    setLive(next);
    if (wheelEnd.current !== null) clearTimeout(wheelEnd.current);
    wheelEnd.current = setTimeout(() => commitLive(next), WHEEL_SETTLE_MS);
  };
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return a === undefined || b === undefined ? null : Math.hypot(a.x - b.x, a.y - b.y);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "touch") return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pinchFrom.current = spread();
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const now = spread();
    if (now === null || pinchFrom.current === null || pinchFrom.current === 0) return;
    setLive(clampZoom(factor * (now / pinchFrom.current)));
    pinchFrom.current = now;
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    pinchFrom.current = spread();
    if (pointers.current.size === 0 && live !== null) commitLive(live);
  };

  return (
    <>
      <ViewerHeader kind="image" path={path} where={where} meta={meta}>
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={stored === "fit" && live === null}
          onClick={() => setZoom("fit")}
        >
          Fit
        </Button>
        <Button
          variant="secondary"
          size="sm"
          aria-label={`Zoom ${percent(factor)}, show actual size`}
          className="tabular-nums"
          onClick={() => setZoom("actual")}
        >
          {percent(factor)}
        </Button>
      </ViewerHeader>
      <div
        ref={box}
        data-slot="viewer-image"
        data-viewer-keys=""
        role="group"
        aria-label={`${fileName(path)} at ${percent(factor)}`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onWheel={onWheel}
        onDoubleClick={() => setZoom(stored === "fit" ? "actual" : "fit")}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="grid min-h-0 flex-1 touch-pan-x touch-pan-y place-items-center overflow-auto bg-canvas p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <img
          src={url}
          alt={fileName(path)}
          draggable={false}
          onLoad={(event) =>
            setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })
          }
          style={{
            width: natural === null ? undefined : natural.width * factor,
            height: natural === null ? undefined : natural.height * factor,
            transform: `rotate(${rotation}deg)`,
          }}
          className="max-w-none rounded-sm"
        />
      </div>
    </>
  );
}
