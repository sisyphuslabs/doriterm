import { ShieldCheck } from "lucide-react";
import { TONE_LABEL, type LinkTone } from "./map-model.ts";
import { Capsule } from "./map-packets.tsx";

/** The legend: a short sample of each link style on the map now, with its word, then the relay's capsule and direct. */
export function MapLegend({
  tones,
  relay,
  direct,
}: {
  readonly tones: readonly LinkTone[];
  readonly relay: boolean;
  readonly direct: boolean;
}) {
  return (
    <ul aria-label="Legend" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
      {relay ? (
        <li className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <svg aria-hidden width={18} height={12} viewBox="-9 -6 18 12" className="dmap-legend-line">
            <Capsule compact={false} />
          </svg>
          Sealed by the Encrypted Relay
        </li>
      ) : null}
      {tones.map((tone) => (
        <li key={tone} className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <svg aria-hidden width={20} height={8} viewBox="0 0 20 8" className="dmap-legend-line">
            <path d="M1 4 L19 4" className="dmap-link" data-tone={tone} />
          </svg>
          {TONE_LABEL[tone]}
        </li>
      ))}
      {direct ? (
        <li className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <svg aria-hidden width={20} height={8} viewBox="0 0 20 8" className="dmap-legend-line">
            <path d="M1 4 L19 4" className="dmap-link" data-tone="standby" data-path="direct" />
          </svg>
          Direct, not through the relay
        </li>
      ) : null}
    </ul>
  );
}

/** The line over the map: how many machines answer, their terminals, and how each is reached. */
export function MapStats({
  reachable,
  machines,
  terminals,
  sealed,
  direct,
}: {
  readonly reachable: number;
  readonly machines: number;
  readonly terminals: number;
  readonly sealed: number;
  readonly direct: number;
}) {
  return (
    <p
      data-slot="dmap-stats"
      className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
    >
      <span>
        <b className="font-semibold text-foreground tabular-nums">{reachable}</b> of {machines} machines reachable
      </span>
      <span>
        <b className="font-semibold text-foreground tabular-nums">{terminals}</b> terminals
      </span>
      <span className="dmap-sealed-count" data-none={sealed === 0 || undefined}>
        <ShieldCheck aria-hidden className="size-3.5" />
        {sealed === 0 ? "None through the Encrypted Relay now" : `${sealed} sealed through the Encrypted Relay`}
      </span>
      {direct > 0 ? (
        <span>
          <b className="font-semibold text-foreground tabular-nums">{direct}</b> direct
        </span>
      ) : null}
    </p>
  );
}
