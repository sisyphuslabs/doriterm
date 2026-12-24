import { base64urlEncode } from "@doriface/crypto";
import { type Keyholder, remoteKeyholder } from "@doriface/vault";
import { useEffect, useSyncExternalStore } from "react";
import { connectionStore, useConnection } from "../connection/store.ts";
import { desktopKeyholderCall, desktopVaultContext } from "../desktop/bridge.ts";
import { loadSignKey } from "../mesh/identity.ts";
import { slotKeys } from "../mesh/identity-slots.ts";
import { selectedContext, useSelectedMesh } from "../mesh/membership-state.ts";
import { deviceStore } from "../storage/idb.ts";
import { openVaultWorker } from "./app-vault-key.ts";
import { MeshVault, type MeshVaultSnapshot, type VaultScope, type VaultVouch } from "./mesh-vault.ts";
import { vaultScope } from "./vault-scope.ts";

/**
 * Where this device's tier keys are held: the desktop app's main process, else a worker of this page. Either way the
 * page gets handles that use a key, never a tier key. In the iOS and Android apps it hands the worker the device key.
 */
async function openKeyholder(): Promise<Keyholder> {
  const desktop = desktopKeyholderCall();
  if (desktop !== null) return remoteKeyholder(desktop);
  return openVaultWorker(
    deviceStore,
    () => new Worker(new URL("./vault-worker.ts", import.meta.url), { type: "module", name: "vault" }),
  );
}

let keyholder: Promise<Keyholder> | undefined;

const vouchOf = (vouch: ((input: VaultVouch) => Promise<void>) | null) => (vouch === null ? {} : { vouch });

/**
 * A test hook, as crash-probe is: e2e sets `window.__dorifaceVaultScope` before the page loads to a function giving a
 * membership of the page's own whose machines' copies live in the page, so the vault's real keys and crypto run without
 * a mesh join. Nothing in the app sets it.
 */
function vaultScopeProbe(): Promise<VaultScope> | undefined {
  const probe: unknown = Reflect.get(globalThis, "__dorifaceVaultScope");
  return typeof probe === "function" ? Reflect.apply(probe, undefined, []) : undefined;
}

export const meshVault = new MeshVault({
  scope: () =>
    vaultScopeProbe() ??
    vaultScope({
      context: selectedContext,
      connection: () => connectionStore.state,
      signer: async (slot) => {
        const card = await loadSignKey(slotKeys(deviceStore, slot));
        return { signPub: base64urlEncode(card.publicKey), sign: (message) => card.sign(message) };
      },
    }),
  key: () => {
    keyholder ??= openKeyholder();
    keyholder.catch(() => {
      keyholder = undefined;
    });
    return keyholder;
  },
  storage: deviceStore,
  now: () => new Date().toISOString(),
  ...vouchOf(desktopVaultContext()),
});

/**
 * The mesh vault as Settings shows it; syncs whenever this page's connection opens, and again once the selected
 * machine's membership arrives on that connection (a paired device admitted while connected, #3069).
 */
export function useMeshVault(): MeshVaultSnapshot {
  const connection = useConnection();
  const open = connection.phase === "open" ? connection.connection : null;
  const mesh = useSelectedMesh();
  useEffect(() => {
    if (open === null) meshVault.offline();
    else void meshVault.sync();
  }, [open, mesh]);
  return useSyncExternalStore(meshVault.subscribe, () => meshVault.snapshot);
}
