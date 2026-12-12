import type { HcConnection } from "@doriface/client";
import type { ChangesFile, ChangesSummary } from "@doriface/protocol/panels";
import { Button, cn, EmptyState, Input, ROW_FEEL, Spinner } from "@doriface/ui";
import { FileText, FileWarning } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { CHANGES_COMMITTED } from "./changes-kind.ts";
import { commitAll, readChanges, type GitRead } from "./read-changes.ts";

type Shown = GitRead<ChangesSummary> | "reading";

export function useChanges(connection: HcConnection, folder: string, on: string | null) {
  const [shown, setShown] = useState<Shown>("reading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setShown("reading");
    readChanges(connection, folder, on).then(
      (read) => current && setShown(read),
      (error: unknown) =>
        current && setShown({ kind: "refused", reason: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [connection, folder, on, attempt]);
  const reread = useCallback(() => setAttempt((n) => n + 1), []);
  return { shown, reread };
}

const where = (changes: ChangesSummary): string => {
  const parts = [changes.branch];
  if (changes.ahead > 0) parts.push(`${changes.ahead} ahead`);
  if (changes.behind > 0) parts.push(`${changes.behind} behind`);
  return parts.join(" \u00b7 ");
};

const filesLabel = (count: number): string => `${count} ${count === 1 ? "file" : "files"}`;

function Counts({ file }: { readonly file: ChangesFile }) {
  if (file.status === "?" || file.status === "A") return <span className="shrink-0 text-xs text-brand">New</span>;
  if (file.status === "D") return <span className="shrink-0 text-xs text-muted-foreground">Deleted</span>;
  return (
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
      +{file.added} {"\u2212"}
      {file.removed}
    </span>
  );
}

/** LEAD-approved copy; the grant check behind it lives in hc (R5). */
export const AGENT_GRANT_COPY =
  "Agents can't commit, switch branches, discard changes or remove worktrees here without your OK. They can still run git in a terminal.";

/** The core says in its hello whether it checks git grants; without them the panel says so instead of implying it. */
function GrantNote({ connection }: { readonly connection: HcConnection }) {
  return (
    <div className="flex flex-col gap-1 px-1 text-xs text-muted-foreground">
      <p>{AGENT_GRANT_COPY}</p>
      {connection.features.has("git") ? null : (
        <p data-slot="needs-newer-core">
          <span className="font-medium text-foreground">Needs a newer core.</span> Live changes and agent permission
          checks need herdr-core with git support.
        </p>
      )}
    </div>
  );
}

function CommitBox(props: {
  readonly connection: HcConnection;
  readonly count: number;
  readonly phone: boolean;
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
  readonly onCommit: (message: string) => Promise<GitRead<null>>;
}) {
  const { connection, count, phone, draft, onDraft, onCommit } = props;
  const [message, setTyped] = useState(draft);
  useEffect(() => setTyped(draft), [draft]);
  const setMessage = (next: string) => {
    setTyped(next);
    onDraft(next);
  };
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setRefusal(null);
    const done = await onCommit(message.trim()).catch((error: unknown) => ({
      kind: "refused" as const,
      reason: error instanceof Error ? error.message : String(error),
    }));
    setBusy(false);
    if (done.kind === "read") setMessage("");
    else setRefusal(done.reason);
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (message.trim() !== "" && !busy) void submit();
      }}
    >
      <Input
        aria-label="Commit message"
        placeholder="Describe this change"
        value={message}
        invalid={refusal !== null}
        onValueChange={setMessage}
        {...(phone ? { className: "h-12 text-base" } : {})}
      />
      {refusal === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          Commit failed: {refusal}
        </p>
      )}
      <Button
        type="submit"
        variant="primary"
        size={phone ? "lg" : "md"}
        loading={busy}
        disabled={message.trim() === ""}
        className={cn("w-full", phone && "h-12")}
      >
        Commit {filesLabel(count)}
      </Button>
      <GrantNote connection={connection} />
    </form>
  );
}

/**
 * A folder's uncommitted changes on its machine with one box to commit them all (design screens 2 and 10). Committing
 * is a person's action here; agents use the SDK, where hc checks the space's grant.
 */
export function ChangesList(props: {
  readonly connection: HcConnection;
  readonly folder: string;
  readonly on: string | null;
  readonly selected: string | null;
  readonly onSelect: (path: string) => void;
  readonly phone?: boolean;
  readonly diffOf?: (path: string) => ReactNode;
  readonly draft: string;
  readonly onDraft: (draft: string) => void;
}) {
  const { connection, folder, on, selected, onSelect, phone = false, diffOf, draft, onDraft } = props;
  const { shown, reread } = useChanges(connection, folder, on);
  if (shown === "reading") {
    return (
      <p role="status" className="flex items-center gap-2 p-3 text-sm text-muted-foreground">
        <Spinner /> Reading changes…
      </p>
    );
  }
  if (shown.kind === "refused") {
    return (
      <EmptyState
        icon={<FileWarning aria-hidden />}
        title="Can't read changes"
        description={shown.reason}
        actions={<Button onClick={reread}>Retry</Button>}
      />
    );
  }
  const changes = shown.value;
  if (changes.files.length === 0) {
    return (
      <div data-slot="changes" className="flex flex-col gap-1 p-3">
        <p className="text-sm text-muted-foreground">{where(changes)}</p>
        <p className="text-sm text-foreground">Nothing to commit. The tree matches {changes.branch}.</p>
      </div>
    );
  }
  return (
    <div data-slot="changes" className={cn("flex min-h-0 flex-col", phone ? "gap-4" : "gap-3 p-2")}>
      <p
        className={cn(
          "flex items-center justify-between px-2 text-muted-foreground",
          phone ? "text-sm" : "pt-1 text-sm",
        )}
      >
        <span>
          {phone
            ? `${changes.branch} \u00b7 ${filesLabel(changes.files.length)}${changes.ahead > 0 ? ` \u00b7 ${changes.ahead} ahead` : ""}${changes.behind > 0 ? ` \u00b7 ${changes.behind} behind` : ""}`
            : where(changes)}
        </span>
        {phone ? null : <span className="tabular-nums">{filesLabel(changes.files.length)}</span>}
      </p>
      <ul aria-label="Changed files" className="flex flex-col">
        {changes.files.map((file) => (
          <li key={file.path} className="flex flex-col gap-2">
            <button
              type="button"
              aria-current={file.path === selected ? "true" : undefined}
              onClick={() => onSelect(file.path)}
              className={cn(
                "flex h-(--row) items-center gap-2 rounded-md px-2 text-left text-sm text-foreground hover:bg-hover aria-current:bg-selected",
                ROW_FEEL,
                "outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
                phone && "h-12 px-3 text-base",
              )}
            >
              <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate [direction:rtl] text-left">
                <bdi>{file.path}</bdi>
              </span>
              <Counts file={file} />
            </button>
            {file.path === selected && diffOf !== undefined ? diffOf(file.path) : null}
          </li>
        ))}
      </ul>
      <CommitBox
        connection={connection}
        count={changes.files.length}
        phone={phone}
        draft={draft}
        onDraft={onDraft}
        onCommit={async (message) => {
          const done = await commitAll(connection, folder, message, on);
          if (done.kind === "read") {
            reread();
            window.dispatchEvent(new Event(CHANGES_COMMITTED));
          }
          return done;
        }}
      />
    </div>
  );
}
