import { IconButton, type Waiting } from "@doriface/ui";
import { Plus } from "lucide-react";
import type { MachineEntry } from "../roster/machine-entries.ts";
import { FilterButton } from "./sidebar-filter-field.tsx";
import type { SpacesGroupProps } from "./spaces-group.tsx";

/** A grouped list has per-machine counts and actions. The phone and rail already have their own controls. */
export function sectionHeading({
  count,
  local,
  rail,
  phone,
  filterable,
  start,
  waiting,
}: Pick<SpacesGroupProps, "rail" | "phone" | "filterable"> & {
  readonly count: number | undefined;
  readonly local: MachineEntry | undefined;
  readonly start: () => void;
  readonly waiting: Waiting | null;
}) {
  const label = count === undefined ? {} : { count };
  const showFilter = filterable && !rail;
  const showNew = count !== undefined && local !== undefined && !rail && !phone;
  if (!showFilter && !showNew) return label;
  return {
    ...label,
    action: (
      <span className="-mr-1 flex items-center gap-0.5">
        {showFilter ? <FilterButton /> : null}
        {showNew ? <IconButton label="New space" icon={<Plus />} waiting={waiting} onClick={start} /> : null}
      </span>
    ),
  };
}
