import { IconButton, Menu, MenuItem, MenuReason, type Space } from "@doriface/ui";
import type { EntrySpot } from "@doriface/protocol/layout";
import { ArrowDown, ArrowUp, Ellipsis, Pencil, X } from "lucide-react";
import { useId } from "react";
import { useSpaceClosing } from "./space-close-context.ts";
import { useSpaceRenaming } from "./space-rename-context.ts";
import type { SpaceReorder } from "./space-list.tsx";

/**
 * A space row's "..." menu: Rename space asks for the new name; Close space asks before it ends the space's tabs. Move
 * up and Move down are the list's single-pointer path (WCAG 2.5.7), with the move keys the rows themselves take.
 */
export function SpaceActions({
  space,
  reorder,
}: {
  readonly space: Space & { readonly spot?: EntrySpot };
  readonly reorder: SpaceReorder | undefined;
}) {
  return (
    <Menu align="end" trigger={<IconButton label={`More for ${space.name}`} icon={<Ellipsis />} className="size-6" />}>
      <SpaceMenuItems space={space} reorder={reorder} />
    </Menu>
  );
}

/**
 * What can be done with a space: its "..." menu and its right-click menu hold the same items, on a phone its list row's
 * "..." and the space screen's own "..." too.
 */
export function SpaceMenuItems({
  space,
  reorder,
}: {
  readonly space: Pick<Space, "id"> & { readonly spot?: EntrySpot };
  readonly reorder: SpaceReorder | undefined;
}) {
  const renaming = useSpaceRenaming();
  const closing = useSpaceClosing();
  const reason = useId();
  // Both write the same layout, so one reason stands for both.
  const waiting = closing.waiting(space.id, space.spot);
  const why = waiting === null ? {} : { "aria-describedby": reason };
  return (
    <>
      {waiting === null ? null : <MenuReason id={reason}>{waiting}</MenuReason>}
      <MenuItem
        {...why}
        icon={<Pencil />}
        disabled={renaming.refusal(space.id) !== null}
        onClick={() => renaming.ask(space.id)}
      >
        Rename space…
      </MenuItem>
      {reorder === undefined ? null : (
        <>
          <MenuItem
            icon={<ArrowUp />}
            disabled={reorder.index === 0}
            {...(reorder.keys.up === undefined ? {} : { keys: reorder.keys.up })}
            onClick={() => reorder.move(reorder.index - 1)}
          >
            Move up
          </MenuItem>
          <MenuItem
            icon={<ArrowDown />}
            disabled={reorder.index === reorder.count - 1}
            {...(reorder.keys.down === undefined ? {} : { keys: reorder.keys.down })}
            onClick={() => reorder.move(reorder.index + 1)}
          >
            Move down
          </MenuItem>
        </>
      )}
      <MenuItem
        {...why}
        icon={<X />}
        destructive
        disabled={closing.refusal(space.id, space.spot) !== null}
        onClick={() => closing.ask(space.id, space.spot)}
      >
        Close space…
      </MenuItem>
    </>
  );
}
