// The U4 findings (#3459): every rule a row breaks on dev today, with its source and measure. row-hover-audit.e2e.ts
// marks a case fixme only for a violation listed here.
import type { Rule } from "./row-feel.ts";

/**
 * Violations measured on dev before the fixes (U4 findings table in the PR that added this file). Each entry names the
 * source of the violation and what it measured; A row that stops
 * violating passes; a new violation on any row fails.
 */
const BUTTON_HALO = "Button's after:-inset-1 halo (packages/ui/src/components/button.tsx:18)";
const BUTTON_PRESS = "Button's active:scale-[0.97] on the target (packages/ui/src/components/button.tsx:16)";
const BUTTON_EASE = "Button eases every state over --duration-press (packages/ui/src/components/button.tsx:11)";
const SNAPS_OUT = "no transition on the row, so its hover wash snaps off instead of easing over --duration-micro";
const SETTINGS_NAV = {
  hit: { why: `${BUTTON_HALO}: the next row takes the bottom 4 px (#3474), fixed by #3476` },
  press: { why: `${BUTTON_PRESS}: the 199 px row shrinks 6 px (#3474), fixed by #3476` },
  timing: { why: `${BUTTON_EASE}; after #3476 (plain button, no transition) the hover-out snaps instead` },
} as const;
export const KNOWN: Readonly<Record<string, Partial<Record<Rule, { readonly why: string }>>>> = {
  "sidebar space row": { timing: { why: `${SNAPS_OUT} (packages/ui/src/components/space-row.tsx:107)` } },
  "sidebar space row (selected)": {
    selected: {
      why: "hover:bg-hover beats bg-selected, as on #3474 (packages/ui/src/components/space-row.tsx:107-109)",
    },
    timing: { why: `${SNAPS_OUT} (packages/ui/src/components/space-row.tsx:107)` },
  },
  "sidebar agent row": { timing: { why: `${SNAPS_OUT} (packages/ui/src/components/agent-row.tsx:180)` } },
  "sidebar agent row (selected)": {
    selected: {
      why: "hover:bg-hover beats bg-selected, as on #3474 (packages/ui/src/components/agent-row.tsx:180-181)",
    },
    timing: { why: `${SNAPS_OUT} (packages/ui/src/components/agent-row.tsx:180)` },
  },
  "sidebar machine header": {
    hit: { why: `New space on <machine> takes the header's last 5 px: ${BUTTON_HALO} (machine-header.tsx:100)` },
    timing: { why: `${SNAPS_OUT} (packages/ui/src/components/machine-header.tsx:74)` },
  },
  "agent fold": {
    hit: { why: "after:-left-1 after:-right-1 halo past the drawn box (packages/ui/src/components/agent-fold.tsx:85)" },
    press: { why: "active:scale-[0.97] on the target (packages/ui/src/components/agent-fold.tsx:82)" },
    timing: {
      why: "eases every state over --duration-micro, hover-in too (packages/ui/src/components/agent-fold.tsx:80)",
    },
  },
  "menu item": { timing: { why: `${SNAPS_OUT} (data-highlighted:bg-hover, packages/ui/src/components/menu.tsx:213)` } },
  "settings nav row": SETTINGS_NAV,
  "settings nav row (selected)": {
    ...SETTINGS_NAV,
    selected: { why: "hover:bg-hover (0,2,0) beats bg-selected (0,1,0) on Button (#3474), fixed by #3476" },
  },
  "tab bar tab": {
    hit: { why: "after:-inset-x-[2.5px] fills half the gap to the next tab by design (tab-item.tsx:177)" },
    timing: { why: `${SNAPS_OUT} (packages/ui/src/components/tab-item.tsx:161)` },
  },
  "tab bar tab (selected)": {
    hit: { why: "after:-inset-x-[2.5px] fills half the gap to the next tab by design (tab-item.tsx:177)" },
  },
  "tab close button": {
    hit: { why: `${BUTTON_HALO}, through IconButton (packages/ui/src/components/icon-button.tsx:35)` },
    press: { why: BUTTON_PRESS },
    timing: { why: BUTTON_EASE },
  },
  "agent row action button": {
    hit: { why: `${BUTTON_HALO}, through IconButton (packages/ui/src/components/icon-button.tsx:35)` },
    press: { why: BUTTON_PRESS },
    timing: { why: BUTTON_EASE },
  },
  "file tree row": { timing: { why: `${SNAPS_OUT} (apps/web/src/files/file-tree-view.tsx:33)` } },
  "changed file row": { timing: { why: `${SNAPS_OUT} (apps/web/src/changes/changes-list.tsx:199)` } },
  "inspector tab": {
    hit: {
      why: "after:-inset-x-0.5 widens the tab's hit area past its drawn box (packages/ui/src/components/tabs.tsx:74)",
    },
    timing: { why: `${SNAPS_OUT} (packages/ui/src/components/tabs.tsx:76)` },
  },
  "inspector tab (selected)": {
    hit: {
      why: "after:-inset-x-0.5 widens the tab's hit area past its drawn box (packages/ui/src/components/tabs.tsx:74)",
    },
  },
};
