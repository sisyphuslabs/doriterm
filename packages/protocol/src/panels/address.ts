/**
 * A panel's address, the one string every panel call takes and every panel event carries (#3130):
 * `<machine>/<tabId>/<paneId>` for a pane of a tab, `<machine>/<spaceId>/inspector` for a space's inspector column.
 * `machine` is hc's name for the machine whose documents hold the panel; `local` is the core the caller talks to.
 */
export type PanelAddress = string & { readonly __panelAddress: true };

export type ParsedPanelAddress =
  | { readonly at: "pane"; readonly machine: string; readonly tab: string; readonly pane: string }
  | { readonly at: "inspector"; readonly machine: string; readonly space: string };

export const LOCAL_MACHINE = "local";
const INSPECTOR = "inspector";
const PART = /^[^/\s]+$/;

const isPart = (part: string | undefined): part is string => part !== undefined && PART.test(part);

/** The address's parts, or null for text that is no panel address. */
export function parsePanelAddress(text: string): ParsedPanelAddress | null {
  const [machine, middle, last, ...rest] = text.split("/");
  if (rest.length > 0 || !isPart(machine) || !isPart(middle) || !isPart(last)) return null;
  return last === INSPECTOR
    ? { at: "inspector", machine, space: middle }
    : { at: "pane", machine, tab: middle, pane: last };
}

/** The address of these parts; refuses a part that would not parse back (empty, a slash, whitespace). */
export function formatPanelAddress(parsed: ParsedPanelAddress): PanelAddress {
  const parts =
    parsed.at === "pane" ? [parsed.machine, parsed.tab, parsed.pane] : [parsed.machine, parsed.space, INSPECTOR];
  if (!parts.every(isPart) || (parsed.at === "pane" && parsed.pane === INSPECTOR)) {
    throw new RangeError(`not a panel address: ${JSON.stringify(parsed)}`);
  }
  return parts.join("/") as PanelAddress;
}

export const paneAddress = (machine: string, tab: string, pane: string): PanelAddress =>
  formatPanelAddress({ at: "pane", machine, tab, pane });

export const inspectorAddress = (machine: string, space: string): PanelAddress =>
  formatPanelAddress({ at: "inspector", machine, space });
