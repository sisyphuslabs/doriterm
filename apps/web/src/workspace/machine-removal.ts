import type { MachineView } from "@doriface/protocol";
import { meshLineHostId } from "../mesh/groups.ts";

/**
 * Whether the app offers Remove for this machine (#2456): one added by hand. A mesh member's line is the reconciler's
 * to keep, and removing a member is a revoke, so its copy-the-revoke-command stays its only way out.
 */
export const removable = (view: MachineView | undefined): view is MachineView =>
  view !== undefined && meshLineHostId(view) === undefined;

export const removeLabel = (name: string): string => `Remove ${name}\u2026`;
