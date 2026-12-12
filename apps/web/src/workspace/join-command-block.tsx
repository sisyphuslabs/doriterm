import type { HcConnection } from "@doriface/client";
import { Button, Notice, SegmentedControl, Spinner } from "@doriface/ui";
import { useEffect, useRef, useState } from "react";
import { useJoinOffer } from "./join-command.ts";
import type { MachineEntry } from "./machines.ts";

const STEPS = [
  { where: "On the machine to add, start a pairing. It prints a link and a code.", command: "doriface-host pair" },
  {
    where: "On this machine, pair with it using that link.",
    command: "doriface-host connect '<link>' < /dev/null",
  },
  {
    where: "Still on this machine, add it under a name. Its terminals then show here.",
    command: "hc machine add --via 'doriface-host connect <hostId>' --name <name>",
  },
] as const;

const codeClass =
  "block rounded-md border border-border bg-surface px-2.5 py-2 font-mono text-sm break-all whitespace-pre-wrap text-foreground select-all";

/** The first entry of `items` whose key was not there when watching started: the machine or member that just came. */
function useArrival<T>(items: readonly T[] | undefined, key: (item: T) => string, watching: boolean): T | undefined {
  const known = useRef<ReadonlySet<string> | null>(null);
  const [arrived, setArrived] = useState<T | undefined>(undefined);
  useEffect(() => {
    if (!watching) {
      known.current = null;
      setArrived(undefined);
      return;
    }
    if (items === undefined) return;
    known.current ??= new Set(items.map(key));
    const fresh = items.find((item) => !known.current?.has(key(item)));
    if (fresh !== undefined) setArrived((current) => current ?? fresh);
  }, [items, key, watching]);
  return arrived;
}

const coreOf = (machine: MachineEntry): string => machine.core;

/** The system of the computer to add: the install line runs on macOS and Linux; Windows joins in the app (#3416). */
export type JoinSystem = "unix" | "windows";

const SYSTEMS = [
  { value: "unix", label: "macOS or Linux" },
  { value: "windows", label: "Windows" },
] as const;

/** What the computer to add is handed: the install line, or on Windows the invite its Doriterm app opens. */
export function joinShown(system: JoinSystem, offer: { readonly command: string; readonly link: string }) {
  return system === "windows"
    ? {
        label: "Join invite",
        text: offer.link,
        where:
          "On the Windows PC, install Doriterm from get.doriterm.com, then open this invite there (or paste it into Connect a device) and choose Join this computer:",
      }
    : {
        label: "Join command",
        text: offer.command,
        where: "On the machine to add, run this. It joins without asking:",
      };
}

/**
 * Shows the one-line command that installs doriface-host on another machine and joins this host's mesh, watches for
 * the new machine to arrive, and keeps the three hand-run steps below under Advanced (#668, #2795).
 */
export function JoinCommandBlock({
  connection,
  open,
  machines = [],
}: {
  readonly connection: HcConnection;
  readonly open: boolean;
  readonly machines?: readonly MachineEntry[];
}) {
  const offer = useJoinOffer(connection, open);
  const watching = open && (offer.phase === "ready" || offer.phase === "joined");
  const added = useArrival(
    machines.filter((machine) => !machine.local),
    coreOf,
    watching,
  );
  const [copied, setCopied] = useState(false);
  const [system, setSystem] = useState<JoinSystem>("unix");
  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text).then(() => setCopied(true));
  };
  const shown = offer.phase === "ready" ? joinShown(system, offer) : null;
  return (
    <div className="flex flex-col gap-4">
      {offer.phase === "asking" ? (
        <p className="flex items-center gap-2 text-prose text-muted-foreground">
          <Spinner /> Asking this host for a join command…
        </p>
      ) : shown !== null ? (
        <div className="flex flex-col gap-2">
          <SegmentedControl
            label="The computer to add runs"
            options={SYSTEMS}
            value={system}
            onValueChange={(next) => {
              setSystem(next);
              setCopied(false);
            }}
          />
          <p className="text-prose text-foreground">{shown.where}</p>
          <code aria-label={shown.label} className={codeClass} title={shown.text}>
            <span className="line-clamp-2">{shown.text}</span>
          </code>
          <div className="flex items-center gap-3">
            <Button variant="primary" onClick={() => copy(shown.text)}>
              {copied ? "Copied" : "Copy"}
            </Button>
            <span className="text-prose text-muted-foreground">It works once, for 10 minutes.</span>
          </div>
          <p role="status" className="flex items-center gap-2 text-prose text-muted-foreground">
            <Spinner /> Waiting for the machine to join…
          </p>
        </div>
      ) : offer.phase === "joined" ? (
        added === undefined ? (
          <Notice title={`${offer.name} joined this host's mesh`}>
            Its terminals show here once its host connects.
          </Notice>
        ) : (
          <Notice title={`Added ${added.name}`}>Its terminals show here.</Notice>
        )
      ) : offer.phase === "expired" ? (
        <Notice tone="warning" title="The command expired">
          Close this dialog and open it again for a new one.
        </Notice>
      ) : offer.phase === "failed" ? (
        <Notice tone="warning" title="No join command">
          {offer.reason}
        </Notice>
      ) : null}
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">Advanced: pair and add by hand</summary>
        <ol className="mt-3 flex flex-col gap-4">
          {STEPS.map((step, index) => (
            <li key={step.command} className="flex flex-col gap-1.5">
              <p className="text-prose text-foreground">
                <span data-numeric className="mr-1.5 text-muted-foreground">
                  {index + 1}.
                </span>
                {step.where}
              </p>
              <code className={codeClass}>{step.command}</code>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}
