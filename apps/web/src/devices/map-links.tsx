import { memo } from "react";
import type { OrbitLayout, OrbitNode } from "./map-layout.ts";
import type { LinkState } from "./map-model.ts";
import { LOCK, MapPackets } from "./map-packets.tsx";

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

/**
 * The orbit's drawing under its nodes: the Encrypted Relay shell with its name on it, every link (the sealed part inside
 * the shell, a lock gate where it crosses, then the part out to its node, styled by its state), the tunnel marks of a
 * direct link, each machine's terminals as satellites, and the packets. A state change swaps data attributes only; a link
 * whose tone just changed is remounted (keyed by its change count) so its arrival plays once.
 */
export const MapLinks = memo(function MapLinks({
  layout,
  states,
  reduced,
}: {
  readonly layout: OrbitLayout;
  readonly states: ReadonlyMap<string, LinkState>;
  readonly reduced: boolean;
}) {
  const { center, relay } = layout;
  const compact = layout.mode === "compact";
  const label = relay.r + 0.5;
  const nodeOf = new Map(layout.nodes.map((node) => [node.id, node]));
  return (
    <svg
      aria-hidden
      className="dmap-links"
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
    >
      <defs>
        <path
          id="dmap-ring-top"
          d={`M${center.x - label} ${center.y} A${label} ${label} 0 0 1 ${center.x + label} ${center.y}`}
        />
        <path
          id="dmap-ring-bottom"
          d={`M${center.x - label} ${center.y} A${label} ${label} 0 0 0 ${center.x + label} ${center.y}`}
        />
      </defs>
      <circle cx={center.x} cy={center.y} r={relay.r} className="dmap-shell" strokeWidth={relay.band} />
      <circle cx={center.x} cy={center.y} r={relay.r + relay.band / 2} className="dmap-shell-edge" />
      <circle cx={center.x} cy={center.y} r={relay.r - relay.band / 2} className="dmap-shell-edge" data-inner />
      {layout.links.map((link) => {
        const state = states.get(link.id);
        if (state === undefined) return null;
        const flowing = state.moving && state.tone === "connecting";
        return (
          <g key={`${link.id}:${state.changes}`} data-dim={state.dimmed || undefined} className="dmap-link-group">
            {link.inner === null ? null : <path d={link.inner} className="dmap-link-inner" />}
            <path
              d={link.outer}
              className="dmap-link"
              data-id={link.id}
              data-tone={state.tone}
              data-path={link.path}
              data-moving={flowing || undefined}
              data-changed={state.changes > 0 || undefined}
            />
            {link.tunnel === null ? null : <path d={link.tunnel} className="dmap-tunnel" />}
            {link.path === "relay" && link.gate !== null ? (
              <g
                className="dmap-gate"
                data-tone={state.tone}
                transform={`translate(${link.gate.x} ${link.gate.y}) scale(${compact ? 0.78 : 1})`}
              >
                <circle r={6.5} />
                <path d={LOCK} />
              </g>
            ) : null}
          </g>
        );
      })}
      <text className="dmap-shell-label" dy={compact ? 2.6 : 3.5} data-compact={compact || undefined}>
        <textPath href="#dmap-ring-top" startOffset="50%" textAnchor="middle">
          ENCRYPTED RELAY
        </textPath>
      </text>
      {compact ? null : (
        <text className="dmap-shell-label" data-minor dy={3}>
          <textPath href="#dmap-ring-bottom" startOffset="50%" textAnchor="middle">
            END-TO-END SEALED
          </textPath>
        </text>
      )}
      {[...states].map(([id, state]) => {
        const node = nodeOf.get(id);
        return node === undefined || state.terminals === 0 ? null : (
          <g key={`sat:${id}`} data-tone={state.tone} data-dim={state.dimmed || undefined} className="dmap-sats">
            <Satellites node={node} count={state.terminals} />
          </g>
        );
      })}
      <MapPackets layout={layout} states={states} reduced={reduced} />
    </svg>
  );
});
