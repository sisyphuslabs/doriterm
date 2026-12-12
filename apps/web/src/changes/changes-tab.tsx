import type { HcConnection } from "@doriface/client";
import { IconButton } from "@doriface/ui";
import { ChevronLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { CHANGES_MOD } from "./changes-kind.ts";
import { ChangesList } from "./changes-list.tsx";
import { DiffCard } from "./diff-pane.tsx";
import type { Panels } from "../workspace/use-panels.ts";

/** What the Changes tab needs from the inspector (CONTRACT.md InspectorContext, narrowed to this tab). */
export interface ChangesTabContext {
  readonly connection: HcConnection;
  readonly on: string | null;
  readonly folder: string | null;
  readonly draft: string;
  readonly selected: string | null;
  readonly setChanges: (next: { readonly draft?: string; readonly path?: string }) => Promise<unknown>;
  readonly openPanel: Panels["openPanel"];
}

const DRAFT_WRITE_MS = 400;

/** The draft goes to the ui doc after typing pauses, so another device and an agent see it without a write per key. */
function useDraftWriter(setChanges: ChangesTabContext["setChanges"]): (draft: string) => void {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(setChanges);
  latest.current = setChanges;
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return (draft) => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => void latest.current({ draft }), DRAFT_WRITE_MS);
  };
}

function UnknownFolder() {
  return (
    <p className="p-3 text-sm text-muted-foreground">
      The focused pane's folder is not known yet, so its changes can't be read. Focus a terminal in a folder.
    </p>
  );
}

export function ChangesInspector(ctx: ChangesTabContext) {
  const onDraft = useDraftWriter(ctx.setChanges);
  useEffect(() => trackFeatureUsed("changes_view"), []);
  const { folder } = ctx;
  if (folder === null) return <UnknownFolder />;
  return (
    <ChangesList
      connection={ctx.connection}
      folder={folder}
      on={ctx.on}
      selected={ctx.selected}
      draft={ctx.draft}
      onDraft={onDraft}
      onSelect={(path) => {
        void ctx.setChanges({ path });
        // Beside the focused terminal, as in screen 2; a diff already there shows the newly picked file instead.
        void ctx.openPanel(
          CHANGES_MOD,
          path.split("/").at(-1) ?? path,
          { folder, path, ...(ctx.on === null ? {} : { on: ctx.on }) },
          { beside: true },
        );
      }}
    />
  );
}

/** Design screen 10: the phone's Changes destination, with the selected file's diff under its row. */
export function ChangesPhone(ctx: ChangesTabContext & { readonly onBack: () => void }) {
  const onDraft = useDraftWriter(ctx.setChanges);
  useEffect(() => trackFeatureUsed("changes_view"), []);
  const { folder } = ctx;
  return (
    <section aria-label="Changes" className="flex min-h-0 flex-1 flex-col bg-background pt-(--safe-top)">
      <header className="grid h-11 shrink-0 grid-cols-[44px_1fr_44px] items-center px-1">
        <IconButton label="Back" size="md" onClick={ctx.onBack} icon={<ChevronLeft aria-hidden />} />
        <h1 className="text-center text-lg font-semibold text-foreground">Changes</h1>
        <span aria-hidden />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4" data-slot="changes-phone-body">
        {folder === null ? (
          <UnknownFolder />
        ) : (
          <ChangesList
            phone
            connection={ctx.connection}
            folder={folder}
            on={ctx.on}
            selected={ctx.selected}
            draft={ctx.draft}
            onDraft={onDraft}
            onSelect={(path) => void ctx.setChanges({ path })}
            diffOf={(path) => <DiffCard connection={ctx.connection} folder={folder} path={path} on={ctx.on} />}
          />
        )}
      </div>
    </section>
  );
}
