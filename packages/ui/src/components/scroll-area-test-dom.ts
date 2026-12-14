export interface FakeEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly pointerType: string;
  readonly pointerId: number;
  readonly button: number;
  readonly buttons: number;
  readonly clientY: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  target: FakeNode | null;
  currentTarget: FakeNode | null;
  defaultPrevented: boolean;
  stopped: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export interface StyleOwner {
  readonly styleWrites: string[];
}

export interface LayoutDoc {
  layoutReads: number;
  getAnimationsCalls: number;
  computedStyleCalls: number;
}

class FakeStyle {
  private readonly owner: StyleOwner;
  private readonly props = new Map<string, string>();
  constructor(owner: StyleOwner) {
    this.owner = owner;
  }
  get height() {
    return this.props.get("height") ?? "";
  }
  set height(v: string) {
    this.setProperty("height", v);
  }
  get transform() {
    return this.props.get("transform") ?? "";
  }
  set transform(v: string) {
    this.setProperty("transform", v);
  }
  get scrollSnapType() {
    return this.props.get("scroll-snap-type") ?? "";
  }
  set scrollSnapType(v: string) {
    this.setProperty("scroll-snap-type", v);
  }
  setProperty(name: string, value: string) {
    this.props.set(name, value);
    this.owner.styleWrites.push(`${name}=${value}`);
  }
  removeProperty(name: string) {
    const prev = this.props.get(name) ?? "";
    this.props.delete(name);
    this.owner.styleWrites.push(`remove:${name}`);
    return prev;
  }
}

export class FakeNode {
  readonly nodeType: number;
  readonly nodeName: string;
  readonly ownerDocument: LayoutDoc;
  parentElement: FakeElement | null = null;
  parentNode: FakeNode | null = null;
  constructor(nodeType: number, nodeName: string, ownerDocument: LayoutDoc) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }
}

export class FakeText extends FakeNode {
  textContent: string;
  constructor(textContent: string, ownerDocument: LayoutDoc) {
    super(3, "#text", ownerDocument);
    this.textContent = textContent;
  }
}

function syncElementChildren(el: FakeElement) {
  el.children.length = 0;
  for (const node of el.childNodes) {
    if (node instanceof FakeElement) el.children.push(node);
  }
}

export class FakeElement extends FakeNode {
  readonly tagName: string;
  readonly namespaceURI = "http://www.w3.org/1999/xhtml";
  readonly childNodes: FakeNode[] = [];
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, ((event: FakeEvent) => void)[]>();
  readonly styleWrites: string[] = [];
  readonly attrWrites: string[] = [];
  readonly captures = new Set<number>();
  readonly style: FakeStyle;
  className = "";
  paddingTop = "2px";
  paddingBottom = "2px";
  computedSnap = "none";
  rectTop = 0;
  scrollTop = 0;
  private clientH = 0;
  private scrollH = 0;

  constructor(tag: string, ownerDocument: LayoutDoc) {
    super(1, tag.toUpperCase(), ownerDocument);
    this.tagName = tag.toUpperCase();
    this.style = new FakeStyle(this);
  }
  get clientHeight() {
    this.ownerDocument.layoutReads += 1;
    return this.clientH;
  }
  set clientHeight(v: number) {
    this.clientH = v;
  }
  get scrollHeight() {
    this.ownerDocument.layoutReads += 1;
    return this.scrollH;
  }
  set scrollHeight(v: number) {
    this.scrollH = v;
  }
  get tabIndex() {
    const raw = this.attributes.get("tabindex");
    return raw === undefined ? -1 : Number(raw);
  }
  set tabIndex(v: number) {
    this.setAttribute("tabindex", String(v));
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  appendChild<T extends FakeNode>(child: T) {
    return this.insertBefore(child, null);
  }
  insertBefore<T extends FakeNode>(child: T, before: FakeNode | null) {
    if (child.parentNode instanceof FakeElement) child.parentNode.removeChild(child);
    const at = before === null ? -1 : this.childNodes.indexOf(before);
    if (at === -1) this.childNodes.push(child);
    else this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    child.parentElement = this;
    syncElementChildren(this);
    return child;
  }
  removeChild<T extends FakeNode>(child: T) {
    const at = this.childNodes.indexOf(child);
    if (at !== -1) this.childNodes.splice(at, 1);
    child.parentNode = null;
    child.parentElement = null;
    syncElementChildren(this);
    return child;
  }
  contains(other: FakeNode | null) {
    for (let cur = other; cur !== null; cur = cur.parentNode) if (cur === this) return true;
    return false;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
    this.attrWrites.push(`${name}=${value}`);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
    this.attrWrites.push(`remove:${name}`);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string) {
    return this.attributes.has(name);
  }
  toggleAttribute(name: string, force?: boolean) {
    const next = force ?? !this.attributes.has(name);
    if (next) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return next;
  }
  getBoundingClientRect() {
    return {
      top: this.rectTop,
      bottom: this.rectTop + this.clientH,
      left: 0,
      right: 8,
      width: 8,
      height: this.clientH,
    };
  }
  getAnimations(): unknown[] {
    this.ownerDocument.getAnimationsCalls += 1;
    return [];
  }
  setPointerCapture(id: number) {
    this.captures.add(id);
  }
  hasPointerCapture(id: number) {
    return this.captures.has(id);
  }
  releasePointerCapture(id: number) {
    this.captures.delete(id);
  }
  addEventListener(type: string, fn: (event: FakeEvent) => void, options?: AddEventListenerOptions) {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
    options?.signal?.addEventListener("abort", () => this.removeEventListener(type, fn), { once: true });
  }
  removeEventListener(type: string, fn: (event: FakeEvent) => void) {
    const list = this.listeners.get(type);
    if (list !== undefined)
      this.listeners.set(
        type,
        list.filter((entry) => entry !== fn),
      );
  }
  dispatchEvent(event: FakeEvent) {
    event.target ??= this;
    event.currentTarget = this;
    for (const fn of Array.from(this.listeners.get(event.type) ?? [])) fn(event);
    if (event.bubbles && !event.stopped) this.parentElement?.dispatchEvent(event);
    return !event.defaultPrevented;
  }
}
