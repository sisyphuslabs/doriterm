import type { ReactNode, SyntheticEvent } from "react";
import type { DspNode } from "./document.ts";
import { useSurface } from "./interaction.tsx";

export function Chevron(): ReactNode {
  return (
    <span aria-hidden className="inline-block text-muted-foreground transition-transform group-open:rotate-90">
      ›
    </span>
  );
}

export function useFold(node: DspNode, open: boolean): (event: SyntheticEvent<HTMLDetailsElement>) => void {
  const surface = useSurface();
  return (event) => {
    const now = event.currentTarget.open;
    if (now !== open) surface?.send({ ev: "toggle", id: node.id, collapsed: !now });
  };
}
