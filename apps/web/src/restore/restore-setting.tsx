import { Button, SettingRow } from "@doriface/ui";
import { useEffect, useState } from "react";
import { loadBrowserIdentity } from "../mesh/identity.ts";
import { DEFAULT_SLOT, slotKeys } from "../mesh/identity-slots.ts";
import { inViewSlot, membershipBundle, useBrowserMembership } from "../mesh/membership-state.ts";
import { deviceStore } from "../storage/idb.ts";
import { enrollRestore, removeRestore } from "./enrollment.ts";
import { browserPasskey, rawCardForEnrollment } from "./passkey.ts";

export function RestoreSetting() {
  const mesh = useBrowserMembership();
  const slot = inViewSlot();
  // The status read for one slot: another slot in view starts again from "unsupported", never from this one's state.
  const [loaded, setLoaded] = useState<{ readonly slot: string; readonly status: "off" | "on" }>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const flag = `restore-enabled:${slot}`;
  const status = loaded?.slot === slot ? loaded.status : "unsupported";
  const setStatus = (next: "off" | "on") => setLoaded({ slot, status: next });

  useEffect(() => {
    let active = true;
    setLoaded(undefined);
    const storage = slotKeys(deviceStore, slot);
    const passkey = browserPasskey();
    // A restore installs into the default slot (restore.ts), so only that slot can be set up.
    if (mesh.phase === "joined" && slot === DEFAULT_SLOT && passkey !== undefined)
      void Promise.all([
        passkey.supported(),
        storage.get("device-key"),
        storage.get("mesh-sign-key"),
        deviceStore.get(flag),
      ]).then(
        ([supported, device, card, enabled]) => {
          const raw = rawCardForEnrollment(navigator.userAgent, device, card);
          if (active && supported && raw !== undefined) setLoaded({ slot, status: enabled === true ? "on" : "off" });
          raw?.fill(0);
          return undefined;
        },
        () => undefined,
      );
    return () => {
      active = false;
    };
  }, [flag, mesh.phase, slot]);

  if (mesh.phase !== "joined" || status === "unsupported") return null;

  const run = async () => {
    const passkey = browserPasskey();
    if (passkey === undefined) return;
    setBusy(true);
    setMessage(undefined);
    const storage = slotKeys(deviceStore, slot);
    try {
      const retained = await membershipBundle(slot)?.read();
      if (retained === undefined) throw new Error("This browser has no current mesh membership.");
      const target = { relayUrl: retained.relayUrl, meshId: mesh.mesh, holders: mesh.machines.slice(0, 8) };
      const identity = await loadBrowserIdentity(storage);
      if (status === "on") {
        await removeRestore(target, identity);
        await deviceStore.put(flag, false);
        setStatus("off");
      } else {
        const raw = rawCardForEnrollment(
          navigator.userAgent,
          await storage.get("device-key"),
          await storage.get("mesh-sign-key"),
        );
        if (raw === undefined) throw new Error("This browser cannot enroll its current keys.");
        try {
          await enrollRestore(passkey, target, identity, raw);
          await deviceStore.put(flag, true);
          setStatus("on");
        } finally {
          raw.fill(0);
        }
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Passkey restore could not be changed.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SettingRow
        title="Passkey restore"
        description={
          status === "on"
            ? "On. This app can ask to rejoin the mesh if its storage is cleared."
            : "Off. Set it up so this app can ask to rejoin the mesh if its storage is cleared."
        }
        control={
          <Button disabled={busy} variant="secondary" onClick={() => void run()}>
            {status === "on" ? "Remove restore key" : "Set up passkey restore"}
          </Button>
        }
      />
      {message === undefined ? null : <p role="status">{message}</p>}
    </>
  );
}
