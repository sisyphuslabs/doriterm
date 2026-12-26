import { type Admission, admissionText } from "../mesh/admission.ts";
import type { MeshVaultSnapshot } from "../vault/mesh-vault.ts";

/** What the API key row says about the key: where it is and who can open it, never the key. */
export function apiKeyDescription(snapshot: MeshVaultSnapshot, admission: Admission | undefined): string {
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
        case "outdated":
          return "In the mesh vault · Update Doriterm on this device to open it";
        case "rolled-back":
          return "This machine handed over an older copy; waiting for a newer one";
        case "saved":
          return snapshot.soniox.openers === 1
            ? "In the mesh vault · 1 device can open it"
            : `In the mesh vault · ${snapshot.soniox.openers} devices can open it`;
      }
  }
}
