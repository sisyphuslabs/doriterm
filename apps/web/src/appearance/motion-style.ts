import { NATURAL, type MotionStyle, STYLE_TOKENS } from "@doriface/ui";

/** The style that plays: the saved one, unless the system's Reduce Motion is on, which makes it Off without changing it. */
export const effectiveMotion = (saved: MotionStyle, systemReduces: boolean): MotionStyle =>
  systemReduces ? "off" : saved;

/**
 * The `--duration-*` a style writes over tokens.css, whose values are Natural's: only the durations that differ, in ms.
 * Off moves nothing, so it keeps Natural's for the cross-fades it plays.
 */
export function motionVariables(style: MotionStyle): Record<string, string> {
  const { duration } = STYLE_TOKENS[style];
  return Object.fromEntries(
    Object.entries(duration)
      .filter(([key, ms]) => ms !== Reflect.get(NATURAL.duration, key))
      .map(([key, ms]) => [`--duration-${key}`, `${ms}ms`]),
  );
}
