import { checkName } from "@doriface/crypto";
import { isJsonObject, type JsonValue, type MachineView } from "@doriface/protocol";
import type { MeshView } from "./mesh-view.ts";
import { attachedOf, meshHostOf } from "./via.ts";

/**
 * The herdr document a member writes the machines attached to its core to (#2997): what every other member reads through
 * its mesh line and adds as a line through that member. It names machines only; how one is reached never leaves its
 * core. Any client can overwrite a document, so it is advisory: the member that serves a line checks the name against
 * its own core's list first.
 */
export const ATTACHED_DOC = "doriface-attached";

export const ATTACHED_DOC_VERSION = 1;

/**
 * `state` is the machine's state on the member's own core (connecting, connected, needs_login or unreachable), so a
 * reader adds only what that core reaches (#3075). A document from a host before it has none: read as unknown.
 */
export type AttachedMachine = { readonly name: string; readonly temporary: boolean; readonly state?: string };

export type AttachedDoc = {
  readonly v: typeof ATTACHED_DOC_VERSION;
  /** The hostId of the member that wrote it. */
  readonly self: string;
  readonly machines: readonly AttachedMachine[];
};

/** Where a host's own mesh and attached lines start: its program and state dir pin both forms. */
export interface LineForms {
  readonly program: string;
  readonly stateDir: string;
}

/**
 * Whether this core may share `machine`: attached here over ssh or a via command, and not a mesh line, a line through
 * another member (one hop only), or a member's own core reached some other way (that member is in the mesh already).
 */
export function shareable(machine: MachineView, view: MeshView, forms: LineForms): boolean {
  if (view.members.some((member) => member.hcId === machine.id)) return false;
  if (machine.via !== true) return true;
  const { program, stateDir } = forms;
  return (
    meshHostOf(machine.target, program, stateDir) === undefined &&
    attachedOf(machine.target, program, stateDir) === undefined
  );
}

export const attachedDocOf = (
  self: string,
  list: readonly MachineView[],
  view: MeshView,
  forms: LineForms,
): AttachedDoc => ({
  v: ATTACHED_DOC_VERSION,
  self,
  machines: list
    .filter((machine) => shareable(machine, view, forms))
    .map((machine) => ({ name: machine.name, temporary: machine.temporary === true, state: machine.state })),
});

/** The machines `value` lists for the member `hostId`, or undefined when it is not that member's document. */
export function parseAttachedDoc(value: JsonValue, hostId: string): readonly AttachedMachine[] | undefined {
  if (!isJsonObject(value) || value["v"] !== ATTACHED_DOC_VERSION || value["self"] !== hostId) return undefined;
  const machines = value["machines"];
  if (!Array.isArray(machines)) return undefined;
  const parsed: AttachedMachine[] = [];
  for (const entry of machines) {
    if (!isJsonObject(entry)) return undefined;
    const { name, temporary, state } = entry;
    if (typeof name !== "string" || !checkName(name) || typeof temporary !== "boolean") return undefined;
    if (state !== undefined && typeof state !== "string") return undefined;
    parsed.push(state === undefined ? { name, temporary } : { name, temporary, state });
  }
  return parsed;
}
