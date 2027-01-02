import type { MeshPendingJoin } from "@doriface/protocol";
import { SettingRow, formatAge } from "@doriface/ui";
import { rowValueClass } from "../appearance/row-classes.ts";
import { shownName } from "./shown-name.ts";

export interface ExpiredJoinRowProps {
  readonly join: MeshPendingJoin;
  readonly holder: string;
  readonly now: number;
}

/** A join whose offer ended: it takes no answer, so the row has none to give. */
export function ExpiredJoinRow({ join, holder, now }: ExpiredJoinRowProps) {
  return (
    <SettingRow
      title={
        join.kind === "agent" || join.kind === "device"
          ? `"${shownName(join.name)}" asked to join`
          : `${join.name} asked to join`
      }
      description={`through ${holder}; its offer ended ${formatAge(Date.parse(join.expiresAt), now)} ago`}
      control={
        <span data-row-value className={rowValueClass} data-mesh-answer="expired">
          Expired
        </span>
      }
    />
  );
}
