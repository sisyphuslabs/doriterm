import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { MapBox } from "./map-layout.ts";
import type { LinkTone } from "./map-model.ts";

/**
 * A state mark that differs by shape as well as colour: a dot in use or standing by, an open arc while connecting, a
 * half disc when it needs a login, an empty ring when unreachable.
 */
export function ToneGlyph({ tone }: { readonly tone: LinkTone }) {
  return (
    <svg aria-hidden viewBox="-6 -6 12 12" className="dmap-glyph" data-tone={tone}>
      {tone === "connecting" ? (
        <path d="M0 -4.5 A4.5 4.5 0 1 1 -4.5 0" fill="none" strokeWidth={2} strokeLinecap="round" />
      ) : tone === "login" ? (
        <>
          <circle r={4.2} fill="none" strokeWidth={1.6} />
          <path d="M0 -4.2 A4.2 4.2 0 0 1 0 4.2 Z" stroke="none" />
        </>
      ) : tone === "unreachable" ? (
        <circle r={4} fill="none" strokeWidth={1.6} />
      ) : (
        <circle r={4.5} stroke="none" />
      )}
    </svg>
  );
}

export interface MapNodeProps {
  readonly id: string;
  readonly box: MapBox;
  readonly icon: ReactNode;
  readonly name: string;
  readonly line: string;
  readonly tone: LinkTone | null;
  /** Its 1-minute load, drawn as a short meter when the core reports one. */
  readonly load?: number | undefined;
  readonly selected: boolean;
  readonly dimmed: boolean;
  /** Bumps on each change of tone after the first sight; a new value plays the arrival pulse once. */
  readonly changes: number;
  readonly onSelect: (id: string) => void;
  readonly self?: boolean;
}

/** One node: a card that is a button, placed by transform so a move never lays out its neighbours. */
export function MapNode({
  id,
  box,
  icon,
  name,
  line,
  tone,
  load,
  selected,
  dimmed,
  changes,
  onSelect,
  self = false,
}: MapNodeProps) {
  return (
    <button
      type="button"
      data-slot="dmap-node"
      data-id={id}
      data-tone={tone ?? undefined}
      data-changed={changes > 0 ? changes : undefined}
      aria-pressed={selected}
      aria-label={[name, line].filter((part) => part !== "").join(", ")}
      onClick={() => onSelect(id)}
      className={cn("dmap-node", self && "dmap-self", dimmed && "dmap-dim")}
      style={{ transform: `translate(${box.x}px, ${box.y}px)`, width: box.w, height: box.h }}
    >
      {changes > 0 ? <span key={changes} aria-hidden className="dmap-pulse" /> : null}
      <span aria-hidden className="dmap-icon">
        {icon}
        {tone === null ? null : <ToneGlyph tone={tone} />}
      </span>
      <span className="flex min-w-0 flex-1 flex-col items-start">
        <span className="w-full truncate text-left text-sm font-medium text-foreground">{name}</span>
        <span className="w-full truncate text-left text-xs text-muted-foreground">{line}</span>
      </span>
      {load === undefined ? null : (
        <span aria-hidden className="dmap-load" title={`load ${load.toFixed(1)}`}>
          <span style={{ transform: `scaleX(${Math.min(1, load / 4)})` }} />
        </span>
      )}
    </button>
  );
}
