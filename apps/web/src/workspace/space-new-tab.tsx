import { IconButton, type Waiting } from "@doriface/ui";
import { Plus } from "lucide-react";

/**
 * A space's New tab, as the round + its nav bar holds (audit F6): the same + the lists' headers carry, so creating is in
 * one place on every screen and no button floats over the tabs where a thumb reaches for the tab bar.
 */
export function SpaceNewTab(props: {
  readonly space: string;
  /** The space's layout takes no new tab although its line is up. */
  readonly disabled: boolean;
  /** The line it starts over is down: a press says why. */
  readonly waiting: Waiting | null;
  readonly onNew: () => void;
}) {
  return (
    <IconButton
      label={`New tab in ${props.space}`}
      icon={<Plus />}
      size="md"
      className="rounded-full bg-selected"
      disabled={props.waiting === null && props.disabled}
      waiting={props.waiting}
      onClick={props.onNew}
    />
  );
}
