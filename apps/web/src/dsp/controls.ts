import type { DspNode } from "./document.ts";

export type CheckedOf = (node: DspNode) => boolean;

const isEl = (node: DspNode, tag: string): boolean => node.k === "el" && node.p["tag"] === tag;
const isForm = (node: DspNode): boolean => isEl(node, "form");
const inputType = (node: DspNode): unknown => node.p["type"];
const isControl = (node: DspNode): boolean =>
  isEl(node, "input") && (inputType(node) === "checkbox" || inputType(node) === "radio");
const nameOf = (node: DspNode): string | undefined =>
  typeof node.p["name"] === "string" && node.p["name"] !== "" ? node.p["name"] : undefined;
export const valueOf = (node: DspNode): string => (typeof node.p["value"] === "string" ? node.p["value"] : "on");

function pathTo(node: DspNode, id: string): DspNode[] | undefined {
  if (node.id === id) return [node];
  for (const child of node.c) {
    const below = pathTo(child, id);
    if (below !== undefined) return [node, ...below];
  }
  return undefined;
}

/** The nearest `form` around a node, the node itself when it is one. */
export function formAround(root: DspNode, id: string): DspNode | undefined {
  return pathTo(root, id)?.findLast(isForm);
}

/** The enabled, named checkboxes and radios of a form in document order, nested forms left out. */
function controlsOf(form: DspNode): DspNode[] {
  return form.c.flatMap((child) => {
    if (isForm(child)) return [];
    return [
      ...(isControl(child) && child.p["disabled"] !== true && nameOf(child) !== undefined ? [child] : []),
      ...controlsOf(child),
    ];
  });
}

/** The radios that share `node`'s name in its form: picking one unchecks the rest. */
export function radioGroup(form: DspNode, node: DspNode): DspNode[] {
  return controlsOf(form).filter((control) => inputType(control) === "radio" && nameOf(control) === nameOf(node));
}

/** The form's values as they are drawn now: a radio group's checked value or null, a checkbox true/false, or an array. */
export function formValues(form: DspNode, checked: CheckedOf): Record<string, unknown> {
  const groups = new Map<string, DspNode[]>();
  for (const control of controlsOf(form)) {
    const name = nameOf(control) as string;
    groups.set(name, [...(groups.get(name) ?? []), control]);
  }
  const values: Record<string, unknown> = {};
  for (const [name, members] of groups) {
    if (members.some((member) => inputType(member) === "radio")) {
      const picked = members.find((member) => inputType(member) === "radio" && checked(member));
      values[name] = picked === undefined ? null : valueOf(picked);
    } else if (members.length === 1) {
      values[name] = checked(members[0] as DspNode);
    } else {
      values[name] = members.filter(checked).map(valueOf);
    }
  }
  return values;
}
