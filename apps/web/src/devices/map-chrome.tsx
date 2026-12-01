import { Button } from "@doriface/ui";
import { Maximize, Minus, Plus } from "lucide-react";
import { TONE_LABEL, type LinkTone } from "./map-model.ts";

/** The legend: a short sample of each link style on the map now, with its word. */
export function MapLegend({ tones }: { readonly tones: readonly LinkTone[] }) {
  return (
    <ul aria-label="Legend" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
      {tones.map((tone) => (
        <li key={tone} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <svg aria-hidden width={20} height={8} viewBox="0 0 20 8" className="dmap-legend-line">
            <path d="M1 4 L19 4" className="dmap-link" data-tone={tone} />
          </svg>
          {TONE_LABEL[tone]}
        </li>
      ))}
    </ul>
  );
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 1.5;
export const ZOOM_STEPS = [MIN_ZOOM, 0.67, 0.8, 1, 1.25, MAX_ZOOM] as const;

/** The nearest step above or below `zoom`, held at the ends. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const next =
    direction === 1
      ? ZOOM_STEPS.find((step) => step > zoom + 0.001)
      : ZOOM_STEPS.findLast((step) => step < zoom - 0.001);
  return next ?? zoom;
}

/** Zoom out, zoom in, and fit the whole map to its card's width. */
export function ZoomControls({
  zoom,
  onZoom,
  onFit,
}: {
  readonly zoom: number;
  readonly onZoom: (zoom: number) => void;
  readonly onFit: () => void;
}) {
  return (
    <div role="group" aria-label="Zoom" className="flex shrink-0 items-center gap-0.5">
      <Button
        size="sm"
        variant="ghost"
        aria-label="Zoom out"
        disabled={zoom <= MIN_ZOOM}
        onClick={() => onZoom(stepZoom(zoom, -1))}
      >
        <Minus aria-hidden />
      </Button>
      <span className="w-10 text-center text-xs tabular-nums text-muted-foreground" aria-live="polite">
        {Math.round(zoom * 100)}%
      </span>
      <Button
        size="sm"
        variant="ghost"
        aria-label="Zoom in"
        disabled={zoom >= MAX_ZOOM}
        onClick={() => onZoom(stepZoom(zoom, 1))}
      >
        <Plus aria-hidden />
      </Button>
      <Button size="sm" variant="ghost" aria-label="Fit the map" onClick={onFit}>
        <Maximize aria-hidden />
      </Button>
    </div>
  );
}
