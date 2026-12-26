/** A syntax node as oxlint hands it to a rule: only its `type` is known, every other key is checked when read. */
export type Node = {
  readonly type: string;
  readonly [key: string]: unknown;
};

export type RuleContext = {
  readonly report: (problem: { readonly node: Node; readonly messageId: string }) => void;
};

export const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && typeof Reflect.get(value, "type") === "string";

export const child = (node: Node, key: string): Node | undefined => {
  const value = node[key];
  return isNode(value) ? value : undefined;
};
