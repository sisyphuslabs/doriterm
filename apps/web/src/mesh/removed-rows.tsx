import type { MeshRemovedStatus } from "@doriface/protocol";
import { SettingRow } from "@doriface/ui";
import { Command } from "./mesh-rows.tsx";
import { REFOUND_COMMAND } from "./mesh-banners.tsx";

export function RemovedRows({ removal }: { readonly removal: MeshRemovedStatus }) {
  const who = removal.members.map((entry) => entry.name).join(", ");
  return (
    <>
      {removal.members.map((entry) => (
        <SettingRow
          key={entry.hostId}
          inline
          title={entry.name}
          description={`removed by a backdated revoke from ${removal.revokedKey.name}'s key that this mesh cannot decide`}
          control={null}
        />
      ))}
      <SettingRow
        title="Re-found the mesh"
        description={
          <>
            <span className="block text-pretty">
              {`The mesh failed closed: no key of ${removal.revokedKey.name}'s gets in, and ${who} cannot rejoin this mesh. ` +
                `On ${who}, leave and found a new mesh, or rotate its keys.`}
            </span>
            <Command command={REFOUND_COMMAND} label="Copy the re-found command" />
          </>
        }
        control={null}
      />
    </>
  );
}
