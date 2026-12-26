import { Badge, Notice } from "@doriface/ui";
import { useState } from "react";
import { useConnectionSettings } from "../connection/store.ts";
import { useAdmission } from "../mesh/admission.ts";
import { SONIOX_DEFAULTS, SONIOX_ENTRY } from "../vault/mesh-vault.ts";
import { useMeshVault } from "../vault/use-mesh-vault.ts";
import { LinkRow, Subgroup } from "./settings-layout.tsx";
import { SonioxKeySheet } from "./soniox-key-sheet.tsx";
import { apiKeyDescription } from "./soniox-status.ts";

const mono = (text: string) => <span className="font-mono [overflow-wrap:anywhere]">{text}</span>;

/**
 * The Soniox group of Settings > Voice input (mockup P6): the key's place in the mesh vault, the model, the Base URL and
 * the vault entry, each opening the key sheet. The key itself is never on screen, only where it is and who can open it.
 */
export function SonioxSettings() {
  const snapshot = useMeshVault();
  const admission = useAdmission(useConnectionSettings().hostId);
  const [sheetOpen, setSheetOpen] = useState(false);

  const saved = snapshot.soniox.kind === "saved" ? snapshot.soniox : null;
  const model = saved === null ? SONIOX_DEFAULTS.model : saved.model;
  const baseUrl = saved === null ? SONIOX_DEFAULTS.baseUrl : saved.baseUrl;
  const closed = snapshot.phase !== "ready";
  const open = () => setSheetOpen(true);

  return (
    <Subgroup title="Soniox" id="voice-soniox">
      <LinkRow
        title="API key"
        detail={apiKeyDescription(snapshot, admission)}
        accessory={
          saved === null ? undefined : <Badge className="shrink-0 rounded-full bg-brand/15 px-2 text-brand">E2E</Badge>
        }
        disabled={closed}
        onClick={open}
      />
      {snapshot.keyChangesWaiting > 0 ? (
        <Notice tone="warning" title="Key change waiting for a desktop to confirm" className="my-2">
          A member of your mesh has a new vault key. This device keeps using the old one until you confirm the change in
          the desktop app.
        </Notice>
      ) : null}
      {snapshot.soniox.kind === "outdated" ? (
        <Notice tone="warning" title="Update Doriterm on this device" className="my-2">
          {snapshot.soniox.kept
            ? "Another device of yours moved the mesh vault to a newer version. Dictation here keeps the Soniox key it had until then. After the update this device opens the vault by itself."
            : "Another device of yours moved the mesh vault to a newer version. After the update this device opens the vault by itself."}
        </Notice>
      ) : null}
      {saved !== null && saved.replace ? (
        <Notice tone="warning" title="Replace this Soniox key" className="my-2">
          A device that could open this key was removed. Replace the key in the Soniox console, then save the new one
          here.
        </Notice>
      ) : null}
      <LinkRow title="Model" detail={mono(model)} disabled={closed} onClick={open} />
      <LinkRow title="Base URL" detail={mono(baseUrl)} disabled={closed} onClick={open} />
      <LinkRow
        title="Vault entry"
        detail={
          saved !== null
            ? mono(`mesh://${SONIOX_ENTRY} · rev ${saved.rev}`)
            : snapshot.soniox.kind === "none"
              ? "Not set"
              : mono(`mesh://${SONIOX_ENTRY}`)
        }
        disabled={closed}
        onClick={open}
      />
      <SonioxKeySheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        model={model}
        baseUrl={baseUrl}
        members={snapshot.members}
      />
    </Subgroup>
  );
}
