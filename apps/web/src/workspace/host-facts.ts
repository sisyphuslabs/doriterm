import type { HcConnection } from "@doriface/client";
import { HOST_INFO_DOC, type HostInfo, type MachineView, parseHostInfo } from "@doriface/protocol";
import { createContext, use, useEffect, useMemo, useState } from "react";
import { rosterFor } from "../roster/roster.ts";

/** What a machine's host wrote about it (null: this machine), or undefined when it wrote nothing or could not be asked. */
export type HostInfoOf = (machine: string | null) => HostInfo | undefined;

export const HostInfoContext = createContext<HostInfoOf>(() => undefined);

export const useHostInfoOf = (): HostInfoOf => use(HostInfoContext);

const where = (machine: string | null) => (machine === null ? {} : { on: machine });

async function readOne(connection: HcConnection, machine: string | null): Promise<HostInfo | undefined> {
  try {
    const doc = await connection.call("doc.get", { name: HOST_INFO_DOC, ...where(machine) });
    return parseHostInfo(doc.value);
  } catch {
    // An offline machine or an older core: its row keeps what hc says about it, nothing more.
    return undefined;
  }
}

/**
 * Each connected machine's `doriface-host` document (its OS, architecture and release), read once per machine and again
 * when its host rewrites it or the feed has a gap; never on a timer, since a host writes it only when it starts.
 */
export function useHostInfos(connection: HcConnection, views: readonly MachineView[]): HostInfoOf {
  const connected = views
    .filter((view) => view.state === "connected")
    .map((view) => view.name)
    .join("\n");
  const [infos, setInfos] = useState<ReadonlyMap<string | null, HostInfo>>(new Map());
  useEffect(() => {
    let live = true;
    const machines: (string | null)[] = [null, ...(connected === "" ? [] : connected.split("\n"))];
    const read = (only: readonly (string | null)[]): void => {
      void (async () => {
        const reads = await Promise.all(
          only.map(async (machine) => [machine, await readOne(connection, machine)] as const),
        );
        if (!live) return;
        setInfos((before) => {
          const next = new Map([...before].filter(([machine]) => machines.includes(machine)));
          for (const [machine, info] of reads)
            if (info === undefined) next.delete(machine);
            else next.set(machine, info);
          return next;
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
  }, [connection, connected]);
  return useMemo(() => (machine: string | null) => infos.get(machine), [infos]);
}
