/**
 * The answer cards' shared look (mockup P4): the card under a waiting agent's output, arriving from 8 px below with
 * the card motion, and its monospace block for what the agent showed.
 */
export const answerFrame =
  "motion-arrive flex flex-col gap-2 rounded-lg border border-border bg-popover px-3 py-2.5 text-sm text-popover-foreground shadow-overlay coarse:gap-3 coarse:p-3 [--arrive-from:translateY(8px)] [--arrive-duration:var(--duration-card)] [--arrive-ease:var(--ease-enter)]";
export const answerBlock =
  "m-0 rounded-md bg-raised px-2.5 py-1.5 font-mono text-[0.8125rem] leading-[1.45] break-all whitespace-pre-wrap text-foreground";
/** A key cap inside a button: drawn in the button's own colour. */
export const answerKeyChip = "[&>span]:border-current/30 [&>span]:bg-transparent [&>span]:text-current";
