import { IconButton } from "@doriface/ui";
import { Plus } from "lucide-react";

/**
 * A space's New tab, as the round + its nav bar holds (audit F6): the same + the lists' headers carry, so creating is in
 * one place on every screen and no button floats over the tabs where a thumb reaches for the tab bar.
 */
export function SpaceNewTab(props: { readonly space: string; readonly disabled: boolean; readonly onNew: () => void }) {
  return (
    <IconButton
      label={`New tab in ${props.space}`}
      icon={<Plus />}
      size="md"
      className="rounded-full bg-selected"
      disabled={props.disabled}
      onClick={props.onNew}
    />
  );
}
