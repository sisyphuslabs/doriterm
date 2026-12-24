// GhosttyCore._readCell: keep two references in either order, even from different cores.
// Module slots 1, 2, 3 denote BLANK_CELL, RENDER_ASCII[0] and RENDER_ASCII[33].
// Fresh blankCell()/asciiCell() results occupy 4 and 5. Check writes before and after read two.
let path = 0;
let reads = 0;
let render = false;
let slot = 0;
let frozen = false;
let fields = 0;
let expectedFields = 0;
let value = 0;
let expected = 0;
let heldSlot = 0;
let heldRender = false;
let held = 0;
let original = 0;

const choose = (branch: number) => {
  if (path === 0 && reads < 2) path = branch;
};
export const inactive = () => choose(1);
export const missingHistory = () => choose(2);
export const missingViewport = () => choose(3);
export const liveV2 = () => choose(4);
export const parsedBlank = () => choose(5);
export const storedV2 = () => choose(6);
export const spaceV2 = () => choose(7);
export const letterV2 = () => choose(8);

const read = (forRender: boolean) => {
  if (path === 0) return;
  heldSlot = slot;
  heldRender = render;
  held = value;
  original = expected;
  // Only actual V2 history blanks, explicit spaces and letters here have underlineStyle.
  expectedFields = path >= 6 ? 6 : 5;
  expected = path === 8 ? 65 : 32;

  // plainCodepoint selects the V2 path. Zero in the viewport uses readBlankCell,
  // but zero in scrollback uses asciiCell(32), just like an explicit space.
  const plain = path === 4 || path >= 6;
  const cp = path === 8 ? 65 : path === 7 ? 32 : 0;
  const history = path === 6;
  const ascii = plain && (cp !== 0 || history);
  const glyph = ascii && cp !== 0 ? cp : 32;
  const shared = ascii ? (glyph === 32 ? 2 : 3) : 1;
  render = forRender;
  slot = render ? shared : 4 + reads;
  frozen = slot <= 3;
  fields = ascii ? 6 : 5;
  value = heldSlot === slot ? held : glyph;
  reads++;
  path = 0;
};
export const publicSnapshot = () => read(false);
export const renderer = () => read(true);

// A caller owns only its public result. Aliased references observe the same write.
export const writeCurrent = () => {
  if (slot === 0 || render) return;
  expected = 88;
  if (!frozen) {
    value = 88;
    if (slot === heldSlot) held = 88;
  }
};
export const writeRetained = () => {
  if (heldSlot === 0 || heldRender) return;
  original = 89;
  held = 89;
  if (slot === heldSlot) value = 89;
};

export const writablePublic = () => render || !frozen;
export const immutableRenderer = () => !render || frozen;
export const boundedReuse = () => !render || slot === (expectedFields === 5 ? 1 : expected === 32 ? 2 : 3);
export const sameShape = () => fields === expectedFields;
export const independentRead = () => value === expected;
export const stableRetained = () => held === original;
