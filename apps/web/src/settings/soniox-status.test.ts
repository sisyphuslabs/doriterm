import { expect, test } from "bun:test";
import type { MeshVaultSnapshot, SonioxView } from "../vault/mesh-vault.ts";
import { apiKeyDescription } from "./soniox-status.ts";

const ready = (soniox: SonioxView): MeshVaultSnapshot => ({
  phase: "ready",
  soniox,
  members: [],
  protection: "non-extractable",
  keyChangesWaiting: 0,
});

test("a device too old for the vault is told to update, never to wait for another device (#3404)", () => {
  for (const kept of [true, false]) {
    const said = apiKeyDescription(ready({ kind: "outdated", kept }), undefined);
    expect(said).toContain("Update Doriterm on this device");
    expect(said).not.toContain("another device");
  }
});
