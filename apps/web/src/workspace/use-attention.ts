import type { Session } from "../roster/session.ts";
import { useEffect, useMemo } from "react";
import { layoutsRead } from "../browser/handed-turns.ts";
import { marksInView, panesInView, withAttention } from "./attention.ts";
import { withHandovers } from "./handed-pages.ts";
import type { MachineLayout } from "../layout/use-layout-docs.ts";
import type { Layout } from "./tab-layout.ts";

/**
 * The sessions as this screen reads them for attention (#611): an agent that finished while its pane was not on screen
 * reads done until this screen shows that pane, and idle here from then on. The pane in view counts as looked at, so an
 * agent finishing on screen asks for nobody. `open` is the terminal a phone shows full screen, null on a desktop that
 * shows a tab. What was looked at is written into this screen's view (`View.seen`), never into the shared document and
 * never for another device. An agent that handed the person a page needs them until they give it back (#5510).
 */
export function useAttention(
  listed: readonly Session[],
  layouts: readonly MachineLayout[],
  layout: Pick<Layout, "active" | "zoomed" | "seen" | "remember">,
  open: string | null,
): readonly Session[] {
  const { active, zoomed, seen, remember } = layout;
  const terminals = useMemo(() => withHandovers(listed, layouts), [listed, layouts]);
  useEffect(() => {
    layoutsRead(layouts.flatMap(({ loaded, machineId }) => (loaded ? [machineId] : [])));
  }, [layouts]);
  useEffect(() => () => layoutsRead([]), []);
  const inView = useMemo(() => (open === null ? panesInView(active, zoomed) : [open]), [open, active, zoomed]);
  const watched = useMemo(() => marksInView(terminals, inView), [terminals, inView]);
  useEffect(() => remember(watched), [remember, watched]);
  return useMemo(() => withAttention(terminals, { ...seen, ...watched }), [terminals, seen, watched]);
}
