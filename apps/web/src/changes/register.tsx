import { LOCAL_MACHINE } from "@doriface/protocol/panels";
import { registerInspectorTab, type InspectorContext } from "../inspector/inspector-registry.ts";
import { ChangesInspector, ChangesPhone, type ChangesTabContext } from "./changes-tab.tsx";

function tabContext(ctx: InspectorContext): ChangesTabContext {
  const changes = ctx.state.changes;
  return {
    connection: ctx.connection,
    on: ctx.machine === LOCAL_MACHINE ? null : ctx.machine,
    folder: ctx.folder ?? (changes?.folder === undefined || changes.folder === "" ? null : changes.folder),
    draft: changes?.draft ?? "",
    selected: changes?.path ?? null,
    openPanel: ctx.openPanel,
    setChanges: (next) =>
      ctx.setState({ changes: { ...changes, folder: ctx.folder ?? changes?.folder ?? "", ...next } }),
  };
}

export const registerChangesTab = (): void =>
  registerInspectorTab({
    id: "changes",
    label: "Changes",
    render: (ctx) => <ChangesInspector {...tabContext(ctx)} />,
    phone: (ctx) => (
      <ChangesPhone {...tabContext(ctx)} onBack={() => void ctx.setState({ open: false })} onSearch={() => undefined} />
    ),
  });
