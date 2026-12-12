import { memo } from "react";
import type { OrbitLayout, OrbitNode } from "./map-layout.ts";
import type { LinkState } from "./map-model.ts";

/** A padlock 6 units wide centred on 0 0: the mark of a link through the Encrypted Relay, and in the legend. */
export const LOCK = "M-2.6 -0.4h5.2v4h-5.2z M-1.6 -0.4v-1.4a1.6 1.6 0 0 1 3.2 0v1.4";

const MAX_SATELLITES = 12;

/** One dot per live terminal on an arc just outside the node, on its far side from this device. */
function Satellites({ node, count }: { readonly node: OrbitNode; readonly count: number }) {
  const shown = Math.min(MAX_SATELLITES, count);
  const ring = node.r + 5;
  const spread = Math.min(Math.PI * 1.5, shown * 0.42);
  return Array.from({ length: shown }, (_, index) => {
    const at = node.angle + (shown === 1 ? 0 : (index / (shown - 1) - 0.5) * spread);
    return (
      <circle
        key={index}
        className="dmap-sat"
        cx={Math.round((node.x + Math.cos(at) * ring) * 10) / 10}
        cy={Math.round((node.y + Math.sin(at) * ring) * 10) / 10}
        r={node.r > 15 ? 1.9 : 1.4}
      />
    );
  });
}

/** A relay link's lock mark: a small card-coloured disc with a hairline and the padlock in the link's tone. */
export function RelayLock({ tone, scale = 1 }: { readonly tone: string; readonly scale?: number }) {
  return (
    <g className="dmap-lock" data-tone={tone} transform={scale === 1 ? undefined : `scale(${scale})`}>
      <circle r={6} />
      <path d={LOCK} />
    </g>
  );
}

/**
 * The orbit's drawing under its nodes: every link styled by its state (a direct one dash-dotted), a lock mark near the
 * node on each link through the Encrypted Relay, and each machine's terminals as satellites. The only endless motion is the stepped dash flow over an in-use or connecting link. A state change
 * swaps data attributes only; a link whose tone just changed is remounted (keyed by its change count) so its arrival
 * plays once.
 */
export const MapLinks = memo(function MapLinks({
  layout,
  states,
}: {
  readonly layout: OrbitLayout;
  readonly states: ReadonlyMap<string, LinkState>;
}) {
  const compact = layout.mode === "compact";
  const nodeOf = new Map(layout.nodes.map((node) => [node.id, node]));
  return (
    <svg
      aria-hidden
      className="dmap-links"
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
    >
      {layout.links.map((link) => {
        const state = states.get(link.id);
        if (state === undefined) return null;
        const flowing = state.moving && state.tone === "connecting";
        const carrying = state.moving && state.tone === "in-use";
        return (
          <g key={`${link.id}:${state.changes}`} data-dim={state.dimmed || undefined} className="dmap-link-group">
            <path
              d={link.d}
              className="dmap-link"
              data-id={link.id}
              data-tone={state.tone}
              data-path={link.path}
              data-moving={flowing || undefined}
              data-changed={state.changes > 0 || undefined}
            />
            {carrying ? <path d={link.d} className="dmap-flow" data-moving /> : null}
            {link.lock === null ? null : (
              <g transform={`translate(${link.lock.x} ${link.lock.y})`}>
                <RelayLock tone={state.tone} scale={compact ? 0.8 : 1} />
              </g>
            )}
          </g>
        );
      })}
      {[...states].map(([id, state]) => {
        const node = nodeOf.get(id);
        return node === undefined || state.terminals === 0 ? null : (
          <g key={`sat:${id}`} data-tone={state.tone} data-dim={state.dimmed || undefined} className="dmap-sats">
            <Satellites node={node} count={state.terminals} />
          </g>
        );
      })}
    </svg>
  );
});
