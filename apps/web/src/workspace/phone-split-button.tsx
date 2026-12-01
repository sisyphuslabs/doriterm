import { IconButton } from "@doriface/ui";
import { Rows2 } from "lucide-react";

/**
 * The phone terminal header's round split button (Q's photo P3, P4). A tab of one pane splits it, a new terminal under
 * this one; a split tab switches between its two panes at once and this one filling the screen.
 */
export function SplitButton(props: { readonly split: boolean; readonly full: boolean; readonly onClick: () => void }) {
  const label = !props.split ? "Split pane" : props.full ? "Show both panes" : "Fill the screen";
  return (
    <IconButton
      label={label}
      size="md"
      icon={<Rows2 aria-hidden />}
      className="shrink-0 rounded-full bg-selected"
      {...(props.split ? { pressed: !props.full } : {})}
      onClick={props.onClick}
    />
  );
}
