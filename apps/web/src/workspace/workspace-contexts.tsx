import type { ReactNode } from "react";
import { CountsReadContext, type CountsSource } from "../devices/use-machine-counts.ts";
import { SpaceSelectionContext, type SpaceSelection } from "../layout/space-selection.ts";
import { type Lines, LinesContext } from "../roster/line-wait.ts";
import { type Machines, MachinesContext } from "../roster/use-machines.ts";
import { HostInfoContext, type HostInfoOf } from "./host-facts.ts";
import { TodoProgressContext, type TodoOf } from "./todo-progress.ts";

/** What every part of a workspace may read, whichever shell shows it. */
export function WorkspaceContexts({
  lines,
  machines,
  hostOf,
  todoOf,
  spaceSelection,
  countsRead,
  children,
}: {
  readonly lines: Lines;
  readonly machines: Machines;
  readonly hostOf: HostInfoOf;
  readonly todoOf: TodoOf;
  readonly spaceSelection: SpaceSelection;
  readonly countsRead: CountsSource;
  readonly children: ReactNode;
}) {
  return (
    <LinesContext value={lines}>
      <MachinesContext value={machines}>
        <HostInfoContext value={hostOf}>
          <TodoProgressContext value={todoOf}>
            <SpaceSelectionContext value={spaceSelection}>
              <CountsReadContext value={countsRead}>{children}</CountsReadContext>
            </SpaceSelectionContext>
          </TodoProgressContext>
        </HostInfoContext>
      </MachinesContext>
    </LinesContext>
  );
}
