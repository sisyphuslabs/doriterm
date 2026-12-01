import { cn } from "@doriface/ui";
import { Monitor } from "lucide-react";
import type { ReactNode } from "react";
import type { MapPoint, OrbitNode } from "./map-layout.ts";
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

const ATTENTION: ReadonlySet<LinkTone> = new Set(["connecting", "login", "unreachable"]);

export interface MapNodeProps {
  readonly node: OrbitNode;
  readonly icon: ReactNode;
  readonly name: string;
  /** Its state word and detail, read to screen readers and searched by tests; shown only when it needs attention. */
  readonly line: string;
  readonly word: string;
  readonly tone: LinkTone;
  readonly terminals: number;
  readonly selected: boolean;
  readonly dimmed: boolean;
  /** Bumps on each change of tone after the first sight; a new value plays the arrival once. */
  readonly changes: number;
  /** It reaches this device through the relay: a return to a live tone plays the seal closing on it. */
  readonly sealed: boolean;
  /** Draw its name: always on a wide map; on a compact one only when it needs attention or is selected. */
  readonly named: boolean;
  readonly onSelect: (id: string) => void;
}

/** One orbit node: a round button placed by transform, its label in the slot the layout chose for it. */
export function MapNode({
  node,
  icon,
  name,
  line,
  word,
  tone,
  terminals,
  selected,
  dimmed,
  changes,
  sealed,
  named,
  onSelect,
}: MapNodeProps) {
  const origin: MapPoint = { x: node.x - node.r, y: node.y - node.r };
  const attention = ATTENTION.has(tone);
  return (
    <button
      type="button"
      data-slot="dmap-node"
      data-id={node.id}
      data-tone={tone}
      data-changed={changes > 0 ? changes : undefined}
      aria-pressed={selected}
      aria-label={[name, line].filter((part) => part !== "").join(", ")}
      onClick={() => onSelect(node.id)}
      className={cn("dmap-node", dimmed && "dmap-dim")}
      style={{ transform: `translate(${origin.x}px, ${origin.y}px)`, width: node.r * 2, height: node.r * 2 }}
    >
      {changes > 0 ? (
        <span key={changes} aria-hidden className="dmap-pulse" data-sealed={(sealed && !attention) || undefined} />
      ) : null}
      <span aria-hidden className="dmap-disc">
        {icon}
      </span>
      <ToneGlyph tone={tone} />
      {terminals > 0 ? (
        <span aria-hidden className="dmap-count">
          {terminals > 99 ? "99+" : terminals}
        </span>
      ) : null}
      <span
        className={cn("dmap-label", !named && "sr-only")}
        data-anchor={node.label.anchor}
        style={{ left: node.label.x - origin.x, top: node.label.y - origin.y, maxWidth: node.label.width + 8 }}
      >
        <span className="dmap-name">{name}</span>
        {attention ? (
          <span aria-hidden className="dmap-word" data-tone={tone}>
            {word}
          </span>
        ) : null}
        <span className="sr-only">{line}</span>
      </span>
    </button>
  );
}

/** This device at the orbit's centre: every link starts here; the shield says what it sends is sealed. */
export function HubNode({
  center,
  line,
  selected,
  onSelect,
}: {
  readonly center: MapPoint & { readonly r: number };
  readonly line: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      data-slot="dmap-node"
      data-id="self"
      aria-pressed={selected}
      aria-label={`This device, ${line}`}
      onClick={onSelect}
      className="dmap-node dmap-self"
      style={{
        transform: `translate(${center.x - center.r}px, ${center.y - center.r}px)`,
        width: center.r * 2,
        height: center.r * 2,
      }}
    >
      <span aria-hidden className="dmap-hub-pulse" />
      <span aria-hidden className="dmap-disc">
        <Monitor />
      </span>
      <svg aria-hidden viewBox="-8 -9 16 18" className="dmap-shield">
        <path d="M0 -8 L7 -5.2 V0.5 C7 5 3.8 7.6 0 9 C-3.8 7.6 -7 5 -7 0.5 V-5.2 Z" />
        <path d="M-3 0.6 L-0.8 2.8 L3.2 -1.6" className="dmap-shield-check" />
      </svg>
      <span className="dmap-label dmap-hub-label" data-anchor="middle">
        <span className="dmap-name">This device</span>
        <span className="sr-only">{line}</span>
      </span>
    </button>
  );
}
