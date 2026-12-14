import { IconButton, Menu, MenuItem } from "@doriface/ui";
import { Ellipsis, Unplug } from "lucide-react";
import type { MeshRevoke } from "../desktop/mesh-revoke.ts";
import type { MachineRow } from "./devices-model.ts";
import { MachineActionButton } from "./machine-action.tsx";

/**
 * A list row's actions: its one state action, then "More" holding Disconnect… for a mesh member (#3439). A row with no
 * menu keeps its place, so every row's Open lines up.
 */
export function MachineRowActions({
  row,
  revoke,
  onDisconnect,
}: {
  readonly row: MachineRow;
  readonly revoke: MeshRevoke | null;
  readonly onDisconnect: (row: MachineRow) => void;
}) {
  return (
    <span className="flex items-center justify-end gap-1">
      <span className="flex justify-end @xl/hub:w-[5.5rem] @xl/hub:[&>button]:w-full">
        <MachineActionButton row={row} />
      </span>
      {revoke !== null && row.member !== undefined ? (
        <Menu align="end" trigger={<IconButton label={`More for ${row.name}`} icon={<Ellipsis />} />}>
          <MenuItem destructive icon={<Unplug aria-hidden />} onClick={() => onDisconnect(row)}>
            Disconnect…
          </MenuItem>
        </Menu>
      ) : (
        <span aria-hidden className="hidden size-(--control-sm) @xl/hub:block" />
      )}
    </span>
  );
}
