import { deviceStore, type KeyValueStore } from "../storage/idb.ts";
import { bundleView } from "./bundle-view.ts";
import { slotKeys } from "./identity-slots.ts";
import { memberships } from "./mesh-record.ts";
import { storedPublicHalves } from "./slot-authority.ts";

/** The machines of every mesh this browser is in, read from storage alone: nothing is loaded or dialled. */
export async function savedMachineIds(storage: KeyValueStore = deviceStore): Promise<readonly string[]> {
  const machines = await Promise.all(
    (await memberships(storage)).map(async ({ records, meshId, keySlot }) => {
      const { signPub = "", devicePub = "" } = await storedPublicHalves(slotKeys(storage, keySlot));
      return bundleView(records, meshId, { signPub, devicePub }).machines;
    }),
  );
  return machines.flat().map(({ hostId }) => hostId);
}
