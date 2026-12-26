import type { HcConnection } from "@doriface/client";
import { LOCAL_MACHINE } from "@doriface/protocol/panels";
import { Badge, Button, cn, Dialog, EmptyState, IconButton, Input, Spinner } from "@doriface/ui";
import { FolderX, GitBranch, GitFork, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { InspectorContext, InspectorTabSpec } from "../inspector/inspector-registry.ts";
import { useMachinesContext } from "../roster/use-machines.ts";
import { useSpaceSelection } from "../workspace/space-selection.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { addWorktree, removeWorktree, useWorktrees } from "./use-worktrees.ts";
import { stateWords, worktreeRows, type WorktreeRow } from "./worktree-rows.ts";

interface ListProps {
  readonly connection: HcConnection;
  readonly folder: string;
  readonly on: string | null;
}

const nameOf = (row: WorktreeRow): string => row.tree.branch ?? "detached";

function Row({
  row,
  onOpen,
  onRemove,
}: {
  readonly row: WorktreeRow;
  readonly onOpen: () => void;
  readonly onRemove: () => void;
}) {
  const state = stateWords(row.state);
  return (
    <li className="group flex items-center gap-1 rounded-md pr-1 hover:bg-hover">
      <button
        type="button"
        aria-label={`${nameOf(row)}, ${row.path}${row.space === null ? "" : ", open"}${state === "" ? "" : `, ${state}`}`}
        aria-current={row.space === null ? undefined : "true"}
        onClick={onOpen}
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2 py-1.5 text-left coarse:min-h-11",
          "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
        )}
      >
        <span className="flex min-w-0 items-center gap-2 text-sm text-foreground">
          <GitBranch aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{nameOf(row)}</span>
          {row.tree.main ? <Badge>main</Badge> : null}
          {row.space === null ? null : <Badge tone="done">Open</Badge>}
        </span>
        <span className="flex min-w-0 items-center gap-2 pl-6 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate [direction:rtl] text-left">
            <bdi>{row.path}</bdi>
          </span>
          <span className="shrink-0 tabular-nums" data-slot="worktree-state">
            {state}
          </span>
        </span>
      </button>
      {row.keep === null ? (
        <IconButton
          size="sm"
          variant="ghost"
          label={`Remove ${nameOf(row)}`}
          icon={<Trash2 aria-hidden />}
          onClick={onRemove}
        />
      ) : null}
    </li>
  );
}

function NewWorktree({ onCreate }: { readonly onCreate: (branch: string) => Promise<string | null> }) {
  const [branch, setBranch] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  return (
    <form
      aria-label="New worktree"
      className="flex flex-col gap-2 border-t border-border p-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const name = branch.trim();
        if (name === "" || busy) return;
        setBusy(true);
        setRefusal(null);
        try {
          const reason = await onCreate(name);
          setRefusal(reason);
          if (reason === null) setBranch("");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex gap-2">
        <Input
          aria-label="Branch for a new worktree"
          placeholder="New or existing branch"
          value={branch}
          invalid={refusal !== null}
          onValueChange={setBranch}
        />
        <Button type="submit" loading={busy} disabled={branch.trim() === ""}>
          Create
        </Button>
      </div>
      {refusal === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          Could not create it: {refusal}
        </p>
      )}
    </form>
  );
}

function RemoveDialog(props: {
  readonly row: WorktreeRow | null;
  readonly removable: boolean;
  readonly onClose: () => void;
  readonly onRemove: (row: WorktreeRow) => Promise<string | null>;
}) {
  const { row, onClose, onRemove } = props;
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ readonly row: WorktreeRow; readonly reason: string } | null>(null);
  const refusal = failure?.row === row ? failure.reason : null;
  return (
    <Dialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      title={`Remove worktree ${row === null ? "" : nameOf(row)}?`}
      description={row === null ? undefined : `Deletes ${row.path}. The branch and its commits stay.`}
      actions={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            loading={busy}
            disabled={!props.removable}
            onClick={async () => {
              if (row === null || busy || !props.removable) return;
              setBusy(true);
              try {
                const reason = await onRemove(row);
                if (reason === null) onClose();
                else setFailure({ row, reason });
              } finally {
                setBusy(false);
              }
            }}
          >
            Remove
          </Button>
        </>
      }
    >
      {refusal === null ? undefined : (
        <p role="alert" className="text-sm text-destructive">
          Git refused: {refusal}
        </p>
      )}
    </Dialog>
  );
}

function WorktreesList({ connection, folder, on }: ListProps) {
  const { shown, states, reread } = useWorktrees(connection, folder, on);
  const { spaces, select } = useSpaceSelection();
  const machines = useMachinesContext();
  const [removing, setRemoving] = useState<WorktreeRow | null>(null);
  useEffect(() => {
    addEventListener("focus", reread);
    return () => removeEventListener("focus", reread);
  }, [reread]);
  if (shown === "reading") {
    return (
      <p role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
        <Spinner /> Reading worktrees…
      </p>
    );
  }
  if (shown.kind === "refused") {
    return (
      <EmptyState
        icon={<GitFork aria-hidden />}
        title="No worktrees here"
        description={`Worktrees lists the checkouts of this folder's git repository: ${shown.reason}.`}
        actions={<Button onClick={reread}>Retry</Button>}
      />
    );
  }
  const rows = worktreeRows(shown.value, states, spaces, on);
  const openAt = (path: string) => machines.start({ cwd: path, ...(on === null ? {} : { on }) });
  return (
    <div data-slot="worktrees" className="flex min-h-0 flex-1 flex-col">
      <p className="flex items-center justify-between px-3 pt-2 pb-1 text-sm text-muted-foreground">
        <span>Checkouts</span>
        <span className="tabular-nums">{rows.length}</span>
      </p>
      <ul aria-label="Worktrees" className="flex flex-col px-1.5 pb-2">
        {rows.map((row) => (
          <Row
            key={row.tree.folder}
            row={row}
            onOpen={() => (row.space === null ? openAt(row.tree.folder) : select(row.space))}
            onRemove={() => setRemoving(row)}
          />
        ))}
      </ul>
      <NewWorktree
        onCreate={async (branch) => {
          const done = await addWorktree(connection, folder, branch, on);
          if (done.kind === "refused") return done.reason;
          trackFeatureUsed("worktree_create");
          reread();
          openAt(done.value);
          return null;
        }}
      />
      <RemoveDialog
        row={removing}
        removable={
          removing !== null &&
          rows.some(
            (row) =>
              row.tree.folder === removing.tree.folder && row.tree.branch === removing.tree.branch && row.keep === null,
          )
        }
        onClose={() => setRemoving(null)}
        onRemove={async (row) => {
          const done = await removeWorktree(connection, folder, row.tree.folder, on);
          reread();
          return done.kind === "read" ? null : done.reason;
        }}
      />
    </div>
  );
}

function WorktreesTabBody({ context }: { readonly context: InspectorContext }) {
  if (context.folder === null) {
    return (
      <EmptyState
        icon={<FolderX aria-hidden />}
        title="Folder not known yet"
        description="Worktrees lists the checkouts of the focused terminal's repository once its machine reports its folder."
      />
    );
  }
  const on = context.machine === LOCAL_MACHINE ? null : context.machine;
  return (
    <WorktreesList
      key={`${context.machine}:${context.folder}`}
      connection={context.connection}
      folder={context.folder}
      on={on}
    />
  );
}

/** The inspector's Worktrees tab (design: Git, Changes and Worktrees; #3209). */
export const WORKTREES_TAB: InspectorTabSpec = {
  id: "worktrees",
  label: "Worktrees",
  render: (context) => <WorktreesTabBody context={context} />,
};
