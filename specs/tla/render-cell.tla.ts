// GhosttyCore._readCell, two reads in either order. A fresh projection of the WASM record is chosen
// after _ensureViewport/_ensureScrollbackLine for each read, even at the same position after a write,
// resize or discard. A category represents the first non-default field; later fields cannot enable reuse.
let ready = false;
let reads = 0;
let cp = 0;
let field = 0;
let render = false;
let expected = 0;
let value = 0;
let slot = -1;
let frozen = false;
let shared = false;
let heldSlot = -1;
let held = 0;
let original = 0;

const load = (code: number, kind: number) => {
  if (!ready && reads < 2) {
    ready = true;
    cp = code;
    field = kind;
  }
};
export const empty = () => load(0, 0);
export const control = () => load(31, 0);
export const space = () => load(32, 0);
export const letter = () => load(65, 0);
export const tilde = () => load(126, 0);
export const nonPrintable = () => load(127, 0);
export const unicode = () => load(28450, 0);
export const legacy = () => load(65, 1);
export const flags = () => load(65, 2);
export const width = () => load(0, 3);
export const colors = () => load(65, 4);
export const grapheme = () => load(65, 5);
export const hyperlink = () => load(65, 6);
export const wrapSpacer = () => load(0, 7);
export const underline = () => load(65, 8);
export const missing = () => load(0, 9);

const read = (forRender: boolean, history: boolean) => {
  if (!ready) return;
  ready = false;
  render = forRender;
  // Reference: decode the character and optional-field category together. Viewport blanks and missing
  // cells have no underlineStyle (9), unlike V2 history blanks and explicit spaces (0).
  const glyph = cp === 0 ? 32 : cp;
  const shape = cp === 0 && field === 0 && !history ? 9 : field;
  expected = glyph * 10 + shape;

  // wasm-bindings.plainCodepoint and the V2 render-only table; -1 denotes the existing decoder.
  const plain = field === 0 && (cp === 0 || (cp >= 32 && cp <= 126));
  shared = forRender && plain && (history || cp !== 0);
  slot = shared ? glyph - 32 : -1;
  frozen = shared;
  value = shared ? (slot + 32) * 10 : expected;
  // Renderer._buildRowContent may read the preceding column while still holding this one. If a
  // second read aliases the held object, its current value is visible through the original reference.
  if (reads === 0) {
    heldSlot = slot;
    held = value;
    original = expected;
  } else if (heldSlot >= 0 && slot === heldSlot) {
    held = value;
  }
  reads++;
};
export const domOrGpu = () => read(true, false);
export const domHistory = () => read(true, true);
export const publicViewport = () => read(false, false);
export const publicHistory = () => read(false, true);

export const sameCell = () => value === expected;
export const publicIsolation = () => render || !shared;
export const immutableReuse = () => !shared || frozen;
export const boundedTable = () => !shared || (slot >= 0 && slot < 95);
export const snapshotStable = () => held === original;
export const reusePlain = () => !render || expected % 10 !== 0 || expected < 320 || expected > 1260 || shared;
