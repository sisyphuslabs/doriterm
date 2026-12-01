import { IconButton } from "@doriface/ui";
import { X } from "lucide-react";
import { createContext, useContext } from "react";
import { useActionKeys } from "../keys/use-action-keys.ts";

/** Closes the viewer pane the header belongs to; null where the viewer is not a pane of the layout. */
export const ViewerClose = createContext<(() => void) | null>(null);

/** The pane's Close button, as a terminal pane's: the same icon, size, name and key (pane.close). */
export function ViewerCloseButton() {
  const close = useContext(ViewerClose);
  const keys = useActionKeys("pane.close");
  if (close === null) return null;
  return (
    <IconButton
      label="Close pane"
      icon={<X />}
      className="size-6 shrink-0 [&_svg:not([data-slot=spinner])]:size-3.5"
      {...(keys === undefined ? {} : { keys })}
      onClick={close}
    />
  );
}
