import type { DspProps } from "../document.ts";
import { nonEmpty } from "../props.ts";

interface DisabledState {
  readonly disabled: boolean;
  readonly reason: string | undefined;
}

export const disabledState = (p: DspProps): DisabledState => {
  const reason = nonEmpty(p["disabled"]);
  return { disabled: p["disabled"] === true || reason !== undefined, reason };
};
