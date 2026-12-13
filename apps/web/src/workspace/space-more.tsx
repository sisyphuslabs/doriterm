import { IconButton, Menu } from "@doriface/ui";
import { Ellipsis } from "lucide-react";
import type { ListedSpace } from "./model.ts";
import { SpaceMenuItems } from "./space-actions.tsx";

/** A space's ⋯ at its nav bar's end: the same items as its list row's ⋯ (rename, close). */
export function SpaceMore({ space }: { readonly space: ListedSpace }) {
  return (
    <Menu align="end" trigger={<IconButton label={`More for ${space.name}`} icon={<Ellipsis />} size="md" />}>
      <SpaceMenuItems space={space} reorder={undefined} />
    </Menu>
  );
}
