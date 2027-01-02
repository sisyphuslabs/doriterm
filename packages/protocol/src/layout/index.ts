export { addTab, editTab, renameSpace, renameTab } from "./document-tabs.ts";
export {
  docSpaces,
  type EntrySpot,
  findSpace,
  findTab,
  type SpaceEntry,
  spaceEntries,
  type TabEntry,
  tabEntries,
  tabsOf,
} from "./document-entries.ts";
export { LAYOUT_DOC, readDocument } from "./document.ts";
export { moveSpace, moveTab, moveTabToSpace, type MovePicks } from "./document-move.ts";
export { removeSpace, removeTab, removeTabs, type TabPick } from "./document-remove.ts";
export type { DocSpace } from "./document-entries.ts";
export type { DocTab, ReadDocument } from "./document.ts";
export type { NewSpace } from "./document-tabs.ts";
export { closeSet, pinEdit, PINS_DOC, placePinned, readPinsDocument, storedPins } from "./pins.ts";
export {
  childrenOf,
  freshId,
  idOf,
  isContainer,
  pixelsOf,
  problemIn,
  typeOf,
  weightOf,
  withField,
  withoutField,
} from "./node.ts";
export type { Axis, Node } from "./node.ts";
export {
  DEVICES_MOD,
  equalize,
  equalizeAt,
  MIN_SHARE,
  modBlock,
  movePane,
  nodeAt,
  paneNode,
  panesOf,
  pathTo,
  placeBeside,
  REMOTE_TERMINAL_MOD,
  remoteTerminalBlock,
  remoteTerminalOf,
  removePane,
  replaceAt,
  replacePane,
  resizeAt,
  splitEvenly,
  splitPane,
  swapPanes,
  terminalBlock,
} from "./tree.ts";
export type { Edge, PaneRef, RemoteTerminal } from "./tree.ts";
export {
  arrangeIds,
  laterRank,
  mergedOrders,
  moveInOrder,
  movedOrder,
  ORDER_DOC,
  orderRank,
  readOrderDocument,
  stampOrder,
  storedOrder,
} from "./order.ts";
export type { OrderRank } from "./order.ts";
export type { SentWrite } from "./sent-write.ts";
export { sameJson, UnansweredWriteError } from "./sent-write.ts";
export { DocWriteError, LayoutDoc } from "./sync.ts";
export type { DocCalls, DocEdit, DocState, EditShown, UnsavedEdits } from "./sync.ts";
