import type { OutputPosition, TerminalAttachParams } from "@doriface/protocol";

/**
 * A core that counts positions in a terminal's output (herdrdev/herdr-core#233): its hello lists this feature, a stream
 * that asks gets a POSITION frame after every paint, and a reattach that names where it left off gets exactly the output
 * it missed when the core still holds it. These fields are not in the vendored hc schema until hc releases them, so they
 * are sent only to a core that says it has them.
 */
export const POSITIONS_FEATURE = "positions";

export interface ResumeParams {
  /** Ask for a POSITION frame after every paint. */
  readonly positions?: boolean;
  /** Where this viewer left off: its stream's last position. */
  readonly since?: OutputPosition;
}

/**
 * How a reattach that named `since` began: `exact`, the output since then and nothing else; `repaint`, a paint because
 * the screen changed shape since (nothing was lost); `gap`, a paint because the core no longer holds that place.
 */
export type Resume = "exact" | "repaint" | "gap";

/** The attach params a core gets: the resume fields only when it counts positions, so an older core sees none. */
export function attachParamsFor(
  features: ReadonlySet<string>,
  params: TerminalAttachParams & ResumeParams,
): TerminalAttachParams & ResumeParams {
  if (features.has(POSITIONS_FEATURE)) return params;
  const { positions: _positions, since: _since, ...plain } = params;
  return plain;
}

/** The attach answer's `resume`, when it named one; undefined for an attach without `since` or an older core. */
export function resumeOf(result: object): Resume | undefined {
  const resume: unknown = Reflect.get(result, "resume");
  return resume === "exact" || resume === "repaint" || resume === "gap" ? resume : undefined;
}
