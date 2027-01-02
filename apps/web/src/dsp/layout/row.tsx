import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { Drawn } from "../drawn.ts";

export function Row({ node: { c, p }, view }: Drawn): ReactNode {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-row items-center gap-2",
        // A wrapping row moves a whole child to a new line instead of squeezing it: without shrink-0 here, a flex
        // child still shrinks before the row ever wraps, and its own text then breaks mid-word at narrow widths.
        // max-w-full bounds a single child wider than the whole row (otherwise it would overflow the viewport
        // instead of wrapping), while still letting a normal child keep its own natural width.
        p["wrap"] === true && "flex-wrap gap-y-1 [&>*]:max-w-full [&>*]:shrink-0",
      )}
    >
      {view(c)}
    </div>
  );
}
