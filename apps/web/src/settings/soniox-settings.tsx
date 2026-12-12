import { Badge, Notice } from "@doriface/ui";
import { useState } from "react";
import { useConnectionSettings } from "../connection/store.ts";
import { type Admission, admissionText, useAdmission } from "../mesh/admission.ts";
import { type MeshVaultSnapshot, SONIOX_DEFAULTS, SONIOX_ENTRY } from "../vault/mesh-vault.ts";
import { useMeshVault } from "../vault/use-mesh-vault.ts";
import { LinkRow, Subgroup } from "./settings-layout.tsx";
import { SonioxKeySheet } from "./soniox-key-sheet.tsx";

function apiKeyDescription(snapshot: MeshVaultSnapshot, admission: Admission | undefined): string {
  switch (snapshot.phase) {
    case "joining":
      return admissionText(admission);
    case "offline":
      return "Connect to one of your machines to open the mesh vault.";
    case "loading":
      return "Opening the mesh vault…";
    case "failed":
      return snapshot.message ?? "Could not open the mesh vault.";
    case "ready":
      switch (snapshot.soniox.kind) {
        case "none":
          return "Not set. Stored encrypted in your mesh vault.";
        case "locked":
          return "In the mesh vault · opens when another device of yours is on";
        case "rolled-back":
          return "This machine handed over an older copy; waiting for a newer one";
        case "saved":
          return snapshot.soniox.openers === 1
            ? "In the mesh vault · 1 device can open it"
            : `In the mesh vault · ${snapshot.soniox.openers} devices can open it`;
      }
  }
}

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
        detail={saved === null ? "Not set" : mono(`mesh://${SONIOX_ENTRY} · rev ${saved.rev}`)}
        disabled={closed}
        onClick={open}
      />
      <SonioxKeySheet open={sheetOpen} onOpenChange={setSheetOpen} />
    </Subgroup>
  );
}
