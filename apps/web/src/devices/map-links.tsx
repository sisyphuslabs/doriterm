import { memo } from "react";
import type { MapLayout } from "./map-layout.ts";
import type { LinkTone } from "./map-model.ts";

export interface LinkState {
  readonly tone: LinkTone;
  readonly moving: boolean;
  readonly dimmed: boolean;
  readonly changes: number;
}

/**
 * Every link as one SVG path. A tone change swaps the path's data attributes (the stylesheet draws each tone); a moving
 * link animates only its dash offset, in steps, and a link whose tone just changed is remounted (keyed by its change
 * count) so its arrival fade plays once.
 */
export const MapLinks = memo(function MapLinks({
  layout,
  states,
}: {
  readonly layout: MapLayout;
  readonly states: ReadonlyMap<string, LinkState>;
}) {
  return (
    <svg
      aria-hidden
      className="dmap-links"
      width={layout.width}
      height={layout.height}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
    >
      {layout.rail === null ? null : <path d={layout.rail} className="dmap-rail" />}
      {layout.links.map((link) => {
        const state = states.get(link.id);
        if (state === undefined) return null;
        // A connecting link marches its own dashes; an in-use link stays solid and carries dots along it.
        return (
          <g key={`${link.id}:${state.changes}`} data-dim={state.dimmed || undefined} className="dmap-link-group">
            <path
              d={link.d}
              className="dmap-link"
              data-id={link.id}
              data-tone={state.tone}
              data-moving={(state.moving && state.tone === "connecting") || undefined}
              data-changed={state.changes > 0 || undefined}
            />
            {state.moving && state.tone === "in-use" ? <path d={link.d} className="dmap-flow" data-moving /> : null}
          </g>
        );
      })}
    </svg>
  );
});
