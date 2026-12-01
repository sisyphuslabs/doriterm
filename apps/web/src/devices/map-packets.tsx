import type { OrbitLayout, OrbitLink } from "./map-layout.ts";
import type { LinkState } from "./map-model.ts";

/** A padlock 6 units wide centred on 0 0: the relay's mark on its gates, its packets and its legend. */
export const LOCK = "M-2.6 -0.4h5.2v4h-5.2z M-1.6 -0.4v-1.4a1.6 1.6 0 0 1 3.2 0v1.4";

const PERIOD_S = 2.8;

export function Capsule({ compact }: { readonly compact: boolean }) {
  return (
    <g className="dmap-capsule" transform={compact ? "scale(0.74)" : undefined}>
      <rect x={-7.5} y={-5} width={15} height={10} rx={5} />
      <path d={LOCK} transform="translate(0 -0.4)" />
    </g>
  );
}

/**
 * One packet along an in-use link, SMIL as in GOAT's graph so it needs no frame loop of ours: it leaves this device as an
 * open dot, turns into a sealed capsule where it passes the gate (which flashes), and is dropped at the machine. A direct
 * link's packet stays a plain dot: nothing seals it on the way. Every packet runs one period, offset by its index, so
 * they never move in step.
 */
function Packet({
  link,
  index,
  compact,
}: {
  readonly link: OrbitLink;
  readonly index: number;
  readonly compact: boolean;
}) {
  const timing = {
    dur: `${PERIOD_S + (index % 4) * 0.3}s`,
    begin: `${-((index * 0.73) % PERIOD_S).toFixed(2)}s`,
    repeatCount: "indefinite",
  };
  const sealAt = Math.min(0.9, Math.max(0.05, link.seal));
  if (link.path !== "relay")
    return (
      <g className="dmap-packet" data-moving>
        <animateMotion {...timing} path={link.run} />
        <circle r={compact ? 2.2 : 2.8} className="dmap-packet-direct" />
      </g>
    );
  return (
    <>
      {link.gate === null ? null : (
        <circle cx={link.gate.x} cy={link.gate.y} r={compact ? 7 : 9.5} className="dmap-gate-flash" opacity={0}>
          <animate
            {...timing}
            attributeName="opacity"
            values="0;0;0.6;0;0"
            keyTimes={`0;${Math.max(0, sealAt - 0.02).toFixed(3)};${sealAt.toFixed(3)};${Math.min(0.99, sealAt + 0.14).toFixed(3)};1`}
          />
        </circle>
      )}
      <g className="dmap-packet" data-moving>
        <animateMotion {...timing} path={link.run} />
        <circle r={compact ? 2.4 : 3.2} className="dmap-packet-open">
          <animate
            {...timing}
            attributeName="opacity"
            values="1;0"
            keyTimes={`0;${sealAt.toFixed(3)}`}
            calcMode="discrete"
          />
        </circle>
        <g opacity={0}>
          <animate
            {...timing}
            attributeName="opacity"
            values="0;1;0"
            keyTimes={`0;${sealAt.toFixed(3)};0.96`}
            calcMode="discrete"
          />
          <Capsule compact={compact} />
        </g>
      </g>
    </>
  );
}

/**
 * The packets on the links that move (at most MAX_MOVING, chosen by the map model). Under reduced motion nothing moves:
 * each in-use relay link shows one capsule parked just past its gate, so the sealed state still reads.
 */
export function MapPackets({
  layout,
  states,
  reduced,
}: {
  readonly layout: OrbitLayout;
  readonly states: ReadonlyMap<string, LinkState>;
  readonly reduced: boolean;
}) {
  const compact = layout.mode === "compact";
  const live = layout.links.filter((link) => {
    const state = states.get(link.id);
    return state !== undefined && state.tone === "in-use" && !state.dimmed && link.path !== "local";
  });
  if (reduced)
    return live.map((link) => {
      if (link.path !== "relay" || link.gate === null) return null;
      const dx = link.gate.x - layout.center.x;
      const dy = link.gate.y - layout.center.y;
      const length = Math.hypot(dx, dy);
      const past = layout.relay.gate * 2 + 9;
      const x = Math.round((link.gate.x + (dx / length) * past) * 10) / 10;
      const y = Math.round((link.gate.y + (dy / length) * past) * 10) / 10;
      return (
        <g key={`parked:${link.id}`} className="dmap-parked" transform={`translate(${x} ${y})`}>
          <Capsule compact={compact} />
        </g>
      );
    });
  return live
    .filter((link) => states.get(link.id)?.moving === true)
    .map((link, index) => <Packet key={`packet:${link.id}`} link={link} index={index} compact={compact} />);
}
