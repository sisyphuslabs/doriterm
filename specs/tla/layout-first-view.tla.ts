// apps/web/src/workspace: a view opened while the first terminal's run has not answered (panels/use-panels.ts openPanel,
// use-tab-opening.ts addTab, use-machine-runs.ts start). The layout is empty; the feed may list the terminal before the
// run answers, and it is then shown in a tab no document holds. Writes go one at a time, in the order they were asked,
// each decided on the document it lands on. Left out: refused writes, other devices, and picks of an existing tab.
type Space = 0 | 1 | 2 | 3; // none, or the write that made it: the terminal's, the panel's, the adoption's
type View = "nothing" | "terminal" | "panel";
let ran = false;
let listed = false;
let answered = false;
let adopting = false;
let terminalSpace: Space = 0;
let panelSpace: Space = 0;
let view: View = "nothing";
let opened = false; // the person opened the panel, from the terminal's unsaved or saved tab
let askedPicks = 0;
let picks = 0;
let panelWaits = false; // its write is queued
let placeWaits = false;
let adoptWaits = false;

export const ask = () => {
  if (ran) return;
  ran = true;
  askedPicks = picks;
};
// The feed lists the terminal: shown alone until a document holds it.
export const list = () => {
  if (!ran || listed) return;
  listed = true;
  if (view === "nothing") view = "terminal";
};
export const openPanel = () => {
  if (!listed || opened) return;
  opened = true;
  panelWaits = true;
  view = "panel";
  picks++;
};
// The run answers and the terminal is placed: behind, once the person went to something else.
export const answer = () => {
  if (!ran || answered) return;
  answered = true;
  placeWaits = true;
  if (picks === askedPicks) view = "terminal";
};
// Adoption of a listed terminal no tab shows (use-adopt-loose.ts); on its first look at once, else after a grace.
export const adopt = () => {
  if (!listed || adopting) return;
  adopting = true;
  adoptWaits = true;
};
// newTabWrite: a terminal already shown is not written again.
export const placeLands = () => {
  if (!placeWaits) return;
  placeWaits = false;
  if (terminalSpace === 0) terminalSpace = panelSpace === 0 ? 1 : panelSpace;
};
export const adoptLands = () => {
  if (!adoptWaits) return;
  adoptWaits = false;
  if (terminalSpace === 0) terminalSpace = 3;
};
// The panel joins the terminal's space, or is saved with the terminal in one.
export const panelLands = () => {
  if (!panelWaits) return;
  panelWaits = false;
  if (terminalSpace === 0) terminalSpace = 2;
  panelSpace = terminalSpace;
};

export const oneSpace = () => panelSpace === 0 || panelSpace === terminalSpace;
export const openedStaysInView = () => !opened || view === "panel";
export const waitedForIsShown = () => !answered || opened || view === "terminal";
