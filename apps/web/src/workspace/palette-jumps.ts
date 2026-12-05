import type { Command } from "@doriface/ui";
import { SECTIONS } from "../settings/settings-sections.tsx";
import type { ListedSpace } from "./model.ts";
import type { PaletteChoice } from "./palette-commands.ts";

const SPACE = "space:";
const SETTINGS = "settings:";

/** The palette's jumps: each space as the sidebar names it, then each Settings section, so typing a place goes there. */
export function jumpCommands(spaces: readonly ListedSpace[]): Command[] {
  return [
    ...spaces.map((space): Command => {
      const row = { id: `${SPACE}${space.id}`, label: space.name, group: "Spaces" };
      return space.machine === undefined ? row : { ...row, hint: space.machine };
    }),
    ...SECTIONS.map((section): Command => ({
      id: `${SETTINGS}${section.id}`,
      label: section.label,
      group: "Settings",
    })),
  ];
}

/** What running a jump row does; null for a row that is not a jump. */
export function jumpOf(id: string): PaletteChoice | null {
  if (id.startsWith(SPACE)) return { kind: "space", key: id.slice(SPACE.length) };
  const section = SECTIONS.find((entry) => id === `${SETTINGS}${entry.id}`);
  return section === undefined ? null : { kind: "settings", section: section.id };
}
