import type { DspProps } from "../document.ts";
import { TONES } from "../spans.tsx";
import { str } from "../props.ts";

export const tone = (p: DspProps): string | undefined => TONES[str(p["tone"]) ?? ""];
