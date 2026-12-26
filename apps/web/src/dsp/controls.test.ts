import { describe, expect, test } from "bun:test";
import { formAround, formValues, radioGroup } from "./controls.ts";
import { DspDocument, type DspNode } from "./document.ts";

const input = (id: string, props: Record<string, unknown>) => ({ id, k: "el", p: { tag: "input", ...props } });

function surface(...inside: unknown[]): DspNode {
  const doc = new DspDocument("root");
  doc.apply([["add", "form", "root", null, { id: "form", k: "el", p: { tag: "form" }, c: inside }]]);
  return doc.root.c[0] as DspNode;
}

const drawn = (node: DspNode): boolean => node.p["checked"] === true;

const sampleForm = () =>
  surface(
    input("s", { type: "radio", name: "size", value: "s" }),
    input("l", { type: "radio", name: "size", value: "l" }),
    input("notify", { type: "checkbox", name: "notify", checked: true }),
    input("a", { type: "checkbox", name: "tags", value: "a", checked: true }),
    input("b", { type: "checkbox", name: "tags", value: "b" }),
    input("c", { type: "checkbox", name: "tags", value: "c", checked: true }),
    input("off", { type: "checkbox", name: "off", checked: true, disabled: true }),
    input("nameless", { type: "checkbox", checked: true }),
  );

describe("formValues", () => {
  test("is what the form draws: a radio group's pick or null, a lone box as a boolean, shared names as an array", () => {
    expect(formValues(sampleForm(), drawn)).toEqual({ size: null, notify: true, tags: ["a", "c"] });
  });

  test("follows the checks the user flipped", () => {
    const flipped = new Set(["l", "b"]);
    const checked = (node: DspNode): boolean => (flipped.has(node.id) ? true : drawn(node));
    expect(formValues(sampleForm(), checked)).toEqual({ size: "l", notify: true, tags: ["a", "b", "c"] });
  });

  test("leaves a nested form's controls to that form", () => {
    const outer = surface(input("x", { type: "checkbox", name: "x", checked: true }), {
      id: "inner",
      k: "el",
      p: { tag: "form" },
      c: [input("y", { type: "checkbox", name: "y", checked: true })],
    });
    expect(formValues(outer, drawn)).toEqual({ x: true });
  });
});

describe("form lookups", () => {
  test("a node's form is the nearest one around it, and a node outside every form has none", () => {
    const doc = new DspDocument("root");
    doc.apply([
      ["add", "form", "root", null, { id: "form", k: "el", p: { tag: "form" }, c: [{ id: "go", k: "button" }] }],
      ["add", "plain", "root", null, { id: "plain", k: "text" }],
    ]);
    expect(formAround(doc.root, "go")?.id).toBe("form");
    expect(formAround(doc.root, "form")?.id).toBe("form");
    expect(formAround(doc.root, "plain")).toBeUndefined();
  });

  test("radios in one group are the ones sharing its name", () => {
    const form = surface(
      input("s", { type: "radio", name: "size", value: "s" }),
      input("l", { type: "radio", name: "size", value: "l" }),
      input("t", { type: "radio", name: "tone", value: "t" }),
    );
    expect(radioGroup(form, form.c[0] as DspNode).map((radio) => radio.id)).toEqual(["s", "l"]);
  });
});
