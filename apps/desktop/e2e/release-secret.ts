import { parseReleaseSecret } from "@doriface/crypto";

/** The seeds behind e2e/release-keys.ts, for specs that sign a fixture manifest; they sign nothing real. */
export const E2E_RELEASE_SECRET = parseReleaseSecret({
  ed25519: "BAxrftgRl/pAp2e42ClLLMnmaRPuPJJLUZLJB1PdOi0=",
  mldsa65: "/38Uvh3x8ik/U3CN+FIZ7Lc9+VVdawJYXaHdtNeZoQA=",
});
