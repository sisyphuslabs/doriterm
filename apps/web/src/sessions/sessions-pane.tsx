import { Button, EmptyState, StatusIndicator, type Waiting } from "@doriface/ui";
import { History } from "lucide-react";
import type { Restorable } from "./restorable.ts";
import type { Running } from "./running.ts";
import { commandLabel, stripControls } from "./command-label.ts";
import { homePath } from "./home-path.ts";
import { restartedAgo } from "./sessions-copy.ts";

export interface SessionsPaneProps {
  readonly rows: readonly Restorable[];
  readonly now: number;
  readonly onRestore: (addresses: readonly string[]) => void;
  /** What Restore of a terminal on that machine waits for: the line to it; null while it can run. */
  readonly waitOf?: (machine: string | undefined) => Waiting | null;
  readonly onDismiss: (addresses: readonly string[]) => void;
  /** Opens a running terminal as a pane to look at; a stopped one has nothing running to open. */
  readonly onPeek?: (address: string) => void;
  readonly running?: readonly Running[];
  readonly onShow?: (address: string) => void;
  /** False where the screen around it already titles it Sessions (the phone's header): the list keeps its line. */
  readonly heading?: boolean;
}

function RestorableRow({
  row,
  now,
  waiting,
  onRestore,
}: { readonly row: Restorable; readonly waiting: Waiting | null } & Pick<SessionsPaneProps, "now" | "onRestore">) {
  const full = stripControls(row.command.join(" "));
  return (
    <li className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2 last:border-b-0 md:flex-nowrap">
      <span aria-hidden className="size-2 shrink-0 rounded-full border border-muted-foreground" />
      {/* On a phone the words take the row's whole width and the actions sit under them, so neither is cut short. */}
      <div className="min-w-0 flex-1 basis-[calc(100%-1.25rem)] md:basis-auto">
        <p className="truncate text-base text-foreground" title={full}>
          {row.name}
          <span className="text-muted-foreground"> · {commandLabel(row.command)}</span>
        </p>
        <p className="truncate text-sm text-muted-foreground">
          {homePath(row.folder)}
          {row.place === undefined ? "" : ` \u00b7 ${row.place}`}
          {row.rerun ? "" : " · typed at the prompt, not run"}
        </p>
      </div>
      <span className="hidden w-20 text-sm text-muted-foreground tabular-nums md:block">
        {row.endedMs === null ? "" : restartedAgo(row.endedMs, now)}
      </span>
      <div className="ml-auto flex items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          className="coarse:h-11 coarse:px-4"
          waiting={waiting}
          onClick={() => onRestore([row.address])}
        >
          Restore
        </Button>
      </div>
    </li>
  );
}

function RunningNow({
  rows,
  now,
  onShow,
  onPeek,
}: {
  readonly rows: readonly Running[];
  readonly now: number;
  readonly onShow: (address: string) => void;
  readonly onPeek?: ((address: string) => void) | undefined;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="flex justify-between px-4 text-sm text-muted-foreground">
        <span>Running now</span>
        <span className="tabular-nums">{rows.length}</span>
      </p>
      <ul className="rounded-lg border border-border bg-card">
        {rows.map((row) => (
          <li
            key={row.address}
            className="flex min-h-12 items-center gap-3 border-b border-border px-4 py-2 last:border-b-0"
          >
            <StatusIndicator status={row.status} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-base text-foreground">{row.title}</p>
              <p className="truncate text-sm text-muted-foreground">{row.where}</p>
            </div>
            <span className="hidden w-20 text-sm text-muted-foreground tabular-nums md:block">
              {restartedAgo(row.startedMs, now)}
            </span>
            {onPeek === undefined ? null : (
              <Button variant="ghost" size="sm" className="coarse:h-11" onClick={() => onPeek(row.address)}>
                Peek
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              className="coarse:h-11 coarse:px-4"
              onClick={() => onShow(row.address)}
            >
              Show
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SessionsPane({
  rows,
  now,
  onRestore,
  waitOf = () => null,
  onDismiss,
  onPeek,
  running = [],
  onShow,
  heading = true,
}: SessionsPaneProps) {
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<History aria-hidden />}
        title="Nothing to restore"
        description="Terminals that stop when a machine restarts show up here, with their folder, command and place in the layout."
      />
    );
  }
  const addresses = rows.map((row) => row.address);
  // All of them wait when one does: they start one after the other.
  const allWait = rows.map((row) => waitOf(row.machine)).find((wait) => wait !== null) ?? null;
  const machine = rows[0]?.machine ?? "A machine";
  const newest = Math.max(...rows.map((row) => row.endedMs ?? 0));
  return (
    <section aria-labelledby="sessions-title" className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-8">
      <header className="flex flex-col gap-1">
        <h1 id="sessions-title" className={heading ? "text-2xl font-semibold text-foreground" : "sr-only"}>
          Sessions
        </h1>
        <p className="text-base text-muted-foreground">
          Terminals that stopped when a machine restarted. Restore brings back the folder, command and layout.
        </p>
      </header>
      <div className="flex flex-col gap-2">
        <p className="flex justify-between px-4 text-sm text-muted-foreground">
          <span>
            Restorable · {machine} restarted {restartedAgo(newest, now)}
          </span>
          <span className="tabular-nums">{rows.length}</span>
        </p>
        <ul className="rounded-lg border border-border bg-card">
          {rows.map((row) => (
            <RestorableRow key={row.address} row={row} now={now} waiting={waitOf(row.machine)} onRestore={onRestore} />
          ))}
        </ul>
        <div className="flex gap-2 pt-2">
          <Button variant="primary" className="coarse:h-11" waiting={allWait} onClick={() => onRestore(addresses)}>
            Restore all {rows.length}
          </Button>
          <Button variant="ghost" className="coarse:h-11" onClick={() => onDismiss(addresses)}>
            Dismiss
          </Button>
        </div>
      </div>
      {running.length === 0 || onShow === undefined ? null : (
        <RunningNow rows={running} now={now} onShow={onShow} onPeek={onPeek} />
      )}
    </section>
  );
}
