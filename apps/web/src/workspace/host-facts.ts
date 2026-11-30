import type { HcConnection } from "@doriface/client";
import { HOST_INFO_DOC, type HostInfo, type MachineView, parseHostInfo } from "@doriface/protocol";
import { createContext, use, useEffect, useMemo, useState } from "react";
import { rosterFor } from "../roster/roster.ts";

/** What a machine's host wrote about it (null: this machine), or undefined when it wrote nothing or could not be asked. */
export type HostInfoOf = (machine: string | null) => HostInfo | undefined;

export const HostInfoContext = createContext<HostInfoOf>(() => undefined);

export const useHostInfoOf = (): HostInfoOf => use(HostInfoContext);

const where = (machine: string | null) => (machine === null ? {} : { on: machine });

/** The document a machine holds (undefined when it has none), or "failed" when it could not be asked. */
async function readOne(connection: HcConnection, machine: string | null): Promise<HostInfo | undefined | "failed"> {
  try {
    const doc = await connection.call("doc.get", { name: HOST_INFO_DOC, ...where(machine) });
    return parseHostInfo(doc.value);
  } catch {
    return "failed";
  }
}

/** Where this device keeps what each machine's host last said, per core, so a machine that is down still names its system. */
const storeKey = (core: string): string => `doriface.host-info.${core}`;

const LOCAL = "";
const keyOf = (machine: string | null): string => machine ?? LOCAL;

function loadKept(core: string): ReadonlyMap<string, HostInfo> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storeKey(core)) ?? "{}");
    if (typeof raw !== "object" || raw === null) return new Map();
    const kept = new Map<string, HostInfo>();
    for (const [machine, value] of Object.entries(raw)) {
      const info = parseHostInfo(value);
      if (info !== undefined) kept.set(machine, info);
    }
    return kept;
  } catch {
    // Storage that is off or holds something unreadable keeps nothing; the next read fills it again.
    return new Map();
  }
}

function saveKept(core: string, kept: ReadonlyMap<string, HostInfo>): void {
  try {
    localStorage.setItem(storeKey(core), JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // A full or blocked storage only loses the memory across reloads; this page still shows what it read.
  }
}

/**
 * Each machine's `doriface-host` document (its OS, architecture and release). A connected machine is read once and again
 * when its host rewrites it or the feed has a gap, never on a timer; what it said is kept on this device, so a machine
 * that is down or wants a login still reads as the system it was last seen as. A machine that answers with no document
 * forgets what was kept.
 */
export function useHostInfos(connection: HcConnection, views: readonly MachineView[]): HostInfoOf {
  const core = connection.hello.core.id;
  const connected = views
    .filter((view) => view.state === "connected")
    .map((view) => view.name)
    .join("\n");
  const [kept, setKept] = useState<{ readonly core: string; readonly infos: ReadonlyMap<string, HostInfo> }>(() => ({
    core,
    infos: loadKept(core),
  }));
  useEffect(() => {
    let live = true;
    const machines: (string | null)[] = [null, ...(connected === "" ? [] : connected.split("\n"))];
    const read = (only: readonly (string | null)[]): void => {
      void (async () => {
        const reads = await Promise.all(
          only.map(async (machine) => [machine, await readOne(connection, machine)] as const),
        );
        if (!live) return;
        setKept((before) => {
          const next = new Map(before.core === core ? before.infos : loadKept(core));
          for (const [machine, info] of reads)
            if (info === undefined) next.delete(keyOf(machine));
            else if (info !== "failed") next.set(keyOf(machine), info);
          saveKept(core, next);
          return { core, infos: next };
        });
      })();
    };
    read(machines);
    const roster = rosterFor(connection);
    const stops = [
      roster.onDoc((on, name) => (name === HOST_INFO_DOC && machines.includes(on) ? read([on]) : undefined)),
      roster.onGap(() => read(machines)),
    ];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection, connected, core]);
  return useMemo(() => {
    const infos = kept.core === core ? kept.infos : loadKept(core);
    return (machine: string | null) => infos.get(keyOf(machine));
  }, [kept, core]);
}
