export type DspProps = Readonly<Record<string, unknown>>;

export interface DspNode {
  readonly id: string;
  readonly k: string;
  readonly p: DspProps;
  readonly c: readonly DspNode[];
}

export interface OpError {
  readonly op: number;
  readonly msg: string;
}

const NO_PROPS: DspProps = {};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function withoutNulls(props: Record<string, unknown>): DspProps {
  return Object.fromEntries(Object.entries(props).filter(([, value]) => value !== null));
}

/**
 * One surface's tree. Every change copies the nodes from the changed one up to the root and leaves the rest as they
 * were, so a view can skip any subtree whose node it already drew.
 */
export class DspDocument {
  readonly #nodes = new Map<string, DspNode>();
  readonly #parents = new Map<string, string>();
  readonly #rootId: string;
  #focus: string | null = null;

  constructor(rootId: string) {
    this.#rootId = rootId;
    this.#nodes.set(rootId, { id: rootId, k: "col", p: NO_PROPS, c: [] });
  }

  get root(): DspNode {
    return this.#nodes.get(this.#rootId) as DspNode;
  }

  get focus(): string | null {
    return this.#focus;
  }

  /** Applies a frame op by op; an op that cannot apply is reported and the rest still apply. */
  apply(ops: readonly unknown[]): OpError[] {
    const errors: OpError[] = [];
    ops.forEach((op, index) => {
      const failure = this.#applyOp(op);
      if (failure !== null) errors.push({ op: index, msg: failure });
    });
    return errors;
  }

  #applyOp(op: unknown): string | null {
    if (!Array.isArray(op) || typeof op[0] !== "string") return "malformed op";
    const [name, ...args] = op as [string, ...unknown[]];
    switch (name) {
      case "add":
        return this.#add(args);
      case "set":
        return this.#set(args);
      case "text":
        return this.#text(args);
      case "splice":
        return this.#splice(args);
      case "move":
        return this.#move(args);
      case "del":
        return this.#delete(args);
      case "focus":
        this.#focus = typeof args[0] === "string" ? args[0] : null;
        return null;
      case "settle":
      case "reveal":
      case "scroll":
      case "suspend":
      case "resume":
        return null;
      default:
        return `unknown op ${name}`;
    }
  }

  #add([id, parentId, before, wire]: unknown[]): string | null {
    if (typeof id !== "string" || typeof parentId !== "string" || !isRecord(wire) || wire["id"] !== id) {
      return "malformed add";
    }
    const parent = this.#nodes.get(parentId);
    if (parent === undefined) return `unknown id ${parentId}`;
    if (before !== null && !parent.c.some((child) => child.id === before)) return `unknown sibling ${String(before)}`;
    const fresh = new Set<string>();
    const node = this.#build(wire, fresh);
    if (typeof node === "string") return node;
    this.#register(node, parentId);
    this.#insert(parentId, node, before === null ? null : String(before));
    return null;
  }

  #build(wire: Record<string, unknown>, fresh: Set<string>): DspNode | string {
    const { id, k, p, c } = wire;
    if (typeof id !== "string" || id === "" || typeof k !== "string") return "malformed node";
    if (this.#nodes.has(id) || fresh.has(id)) return `duplicate id ${id}`;
    fresh.add(id);
    const children: DspNode[] = [];
    for (const child of Array.isArray(c) ? c : []) {
      if (!isRecord(child)) return "malformed node";
      const built = this.#build(child, fresh);
      if (typeof built === "string") return built;
      children.push(built);
    }
    return { id, k, p: isRecord(p) ? withoutNulls(p) : NO_PROPS, c: children };
  }

  #register(node: DspNode, parentId: string): void {
    this.#nodes.set(node.id, node);
    this.#parents.set(node.id, parentId);
    for (const child of node.c) this.#register(child, node.id);
  }

  #forget(node: DspNode): void {
    this.#nodes.delete(node.id);
    this.#parents.delete(node.id);
    for (const child of node.c) this.#forget(child);
  }

  #insert(parentId: string, node: DspNode, before: string | null): void {
    const parent = this.#nodes.get(parentId) as DspNode;
    const at = before === null ? parent.c.length : parent.c.findIndex((child) => child.id === before);
    this.#replace({ ...parent, c: [...parent.c.slice(0, at), node, ...parent.c.slice(at)] });
  }

  #detach(node: DspNode): void {
    const parent = this.#nodes.get(this.#parents.get(node.id) as string) as DspNode;
    this.#replace({ ...parent, c: parent.c.filter((child) => child.id !== node.id) });
  }

  /** Stores `next` for its id and copies each ancestor so it holds the new node. */
  #replace(next: DspNode): void {
    this.#nodes.set(next.id, next);
    const parentId = this.#parents.get(next.id);
    if (parentId === undefined) return;
    const parent = this.#nodes.get(parentId) as DspNode;
    this.#replace({ ...parent, c: parent.c.map((child) => (child.id === next.id ? next : child)) });
  }

  #set([id, props]: unknown[]): string | null {
    if (typeof id !== "string" || !isRecord(props)) return "malformed set";
    const node = this.#nodes.get(id);
    if (node === undefined) return `unknown id ${id}`;
    this.#replace({ ...node, p: withoutNulls({ ...node.p, ...props }) });
    return null;
  }

  #text([id, mode, text]: unknown[]): string | null {
    if (typeof id !== "string" || (mode !== "append" && mode !== "replace") || typeof text !== "string") {
      return "malformed text";
    }
    const node = this.#nodes.get(id);
    if (node === undefined) return `unknown id ${id}`;
    const before = typeof node.p["text"] === "string" ? node.p["text"] : "";
    this.#replace({ ...node, p: { ...node.p, text: mode === "append" ? before + text : text } });
    return null;
  }

  #splice([id, at, del, text]: unknown[]): string | null {
    if (typeof id !== "string" || !Number.isInteger(at) || !Number.isInteger(del) || typeof text !== "string") {
      return "malformed splice";
    }
    const node = this.#nodes.get(id);
    if (node === undefined) return `unknown id ${id}`;
    const before = typeof node.p["text"] === "string" ? node.p["text"] : "";
    const from = at as number;
    const count = del as number;
    if (from < 0 || count < 0 || from + count > before.length) return "splice out of range";
    this.#replace({ ...node, p: { ...node.p, text: before.slice(0, from) + text + before.slice(from + count) } });
    return null;
  }

  #move([id, parentId, before]: unknown[]): string | null {
    if (typeof id !== "string" || typeof parentId !== "string") return "malformed move";
    const node = this.#nodes.get(id);
    if (node === undefined) return `unknown id ${id}`;
    if (id === this.#rootId) return "cannot move the root";
    const parent = this.#nodes.get(parentId);
    if (parent === undefined) return `unknown id ${parentId}`;
    for (let up: string | undefined = parentId; up !== undefined; up = this.#parents.get(up)) {
      if (up === id) return "cannot move a node into its own subtree";
    }
    const target = before === null ? null : String(before);
    if (target === id) return "cannot move a node before itself";
    if (target !== null && !parent.c.some((child) => child.id === target)) return `unknown sibling ${target}`;
    this.#detach(node);
    this.#parents.set(id, parentId);
    this.#insert(parentId, node, target);
    return null;
  }

  #delete([id]: unknown[]): string | null {
    if (typeof id !== "string") return "malformed del";
    const node = this.#nodes.get(id);
    if (node === undefined) return `unknown id ${id}`;
    if (id === this.#rootId) return "cannot delete the root";
    this.#detach(node);
    this.#forget(node);
    if (this.#focus !== null && !this.#nodes.has(this.#focus)) this.#focus = null;
    return null;
  }
}
