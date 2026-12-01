import type { HcConnection } from "@doriface/client";
import {
  inspectorAddress,
  inspectorOf,
  LOCAL_MACHINE,
  readUiDoc,
  withInspector,
  type InspectorState,
  type InspectorTab,
} from "@doriface/protocol/panels";
import type { ReactNode } from "react";
import { registerChangesTab } from "../changes/register.tsx";
import { spaceIdOfKey } from "../layout/view.ts";
import type { ListedSpace } from "../workspace/model.ts";
import type { Layout } from "../workspace/use-layout.ts";
import { inspectorTabs, type InspectorContext } from "./inspector-registry.ts";

// A phone may never load the desktop shell, where the tabs register on a wide screen; the phone's screens need them too.
registerChangesTab();

type MachineLayout = NonNullable<ReturnType<Layout["layoutOf"]>>;

export interface PhoneInspectorArgs {
  readonly tab: InspectorTab;
  readonly space: ListedSpace | undefined;
  /** The layout of the space's machine, whose `doriterm.ui` document holds the space's inspector state. */
  readonly machine: MachineLayout | undefined;
  readonly connection: HcConnection;
  readonly openPanel: Layout["openPanel"];
  readonly onBack: () => void;
}

/**
 * An inspector tab's phone screen for a space (design screens 9 and 10): the same state the desktop column reads and
 * writes, so a draft or a selected file follows the person between devices. Null until the space and its document are
 * known, or when the tab has no phone screen.
 */
export function phoneInspectorView({
  tab,
  space,
  machine,
  connection,
  openPanel,
  onBack,
}: PhoneInspectorArgs): ReactNode {
  const spec = inspectorTabs([tab])[0];
  if (spec?.phone === undefined || space === undefined || machine?.ui === undefined) return null;
  const { editUi } = machine;
  // The listed space's id is its key across machines; the inspector files its state under the document's own id, as the
  // desktop column does, so the two share it.
  const id = spaceIdOfKey(space.id);
  const context: InspectorContext = {
    address: inspectorAddress(space.machine ?? LOCAL_MACHINE, id),
    machine: space.machine ?? LOCAL_MACHINE,
    space: id,
    connection,
    folder: space.dir === "" ? null : space.dir,
    state: inspectorOf(machine.ui, id),
    setState: (next: Partial<InspectorState>) =>
      editUi === undefined ? Promise.resolve(false) : editUi((doc) => withInspector(readUiDoc(doc), id, next)),
    openPanel,
  };
  return spec.phone(context, onBack);
}
