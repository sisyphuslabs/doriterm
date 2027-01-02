import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { str } from "../props.ts";
import { tone } from "./tone.ts";

export function Text({ node: { p } }: { readonly node: DspNode }): ReactNode {
  return (
    <span
      data-selectable
      className={cn("min-w-0", p["truncate"] === true ? "truncate" : "whitespace-pre-wrap break-words", tone(p))}
    >
      {str(p["text"])}
    </span>
  );
}
