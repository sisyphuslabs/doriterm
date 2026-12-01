import type { ViewerState } from "@doriface/protocol/panels";

/** The part of a viewer's state that lives in its pane's props, so an agent sees and changes what the person sees. */
export type ViewerPatch = Pick<ViewerState, "zoom" | "page" | "rotate" | "wrap">;

export type ViewerControl = {
  readonly state: ViewerState | null;
  readonly onChange: (patch: ViewerPatch) => void;
};
