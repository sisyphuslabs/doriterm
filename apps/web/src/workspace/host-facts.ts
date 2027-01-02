import type { HcConnection } from "@doriface/client";
import { HOST_INFO_DOC, type HostInfo, type MachineView, parseHostInfo } from "@doriface/protocol";
import { createContext, use, useEffect, useMemo, useState } from "react";
import { rosterFor } from "../roster/rosters.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";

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

function loadKept(core: string): ReadonlyMap<string, HostInfo> {
  let raw: unknown;
  try {
    raw = JSON.parse(guardedLocalStorage().getItem(storeKey(core)) ?? "{}");
  } catch {
    // Something unreadable was stored: keep nothing, and the next read fills it again.
    return new Map();
  }
  if (typeof raw !== "object" || raw === null) return new Map();
  const kept = new Map<string, HostInfo>();
  for (const [machine, value] of Object.entries(raw)) {
    const info = parseHostInfo(value);
    if (info !== undefined) kept.set(machine, info);
  }
  return kept;
}

const saveKept = (core: string, kept: ReadonlyMap<string, HostInfo>): void =>
  guardedLocalStorage().setItem(storeKey(core), JSON.stringify(Object.fromEntries(kept)));

/** The same documents: the workspace, which reads them all, does not draw again for an answer that changed nothing. */
const sameInfos = (a: ReadonlyMap<string, HostInfo>, b: ReadonlyMap<string, HostInfo>): boolean =>
  JSON.stringify([...a]) === JSON.stringify([...b]);

/**
 * Each machine's `doriface-host` document (its OS, architecture and release). A connected machine is read once and again
 * when its host rewrites it or the feed has a gap, never on a timer; what it said is kept on this device, so a machine
 * that is down or wants a login still reads as the system it was last seen as. A machine that answers with no document
 * forgets what was kept.
 */
export function useHostInfos(connection: HcConnection, views: readonly MachineView[]): HostInfoOf {
  const core = connection.hello.core.id;
  // Kept by each machine's permanent id, so a rename keeps what its host said; looked up by the name hc uses now.
  const ids = useMemo(() => new Map(views.map((view) => [view.name, view.id])), [views]);
  const connected = views
    .filter((view) => view.state === "connected")
    .map((view) => `${view.name}\t${view.id}`)
    .join("\n");
  const [kept, setKept] = useState<{ readonly core: string; readonly infos: ReadonlyMap<string, HostInfo> }>(() => ({
    core,
    infos: loadKept(core),
  }));
  useEffect(() => {
    let live = true;
    const pairs = connected === "" ? [] : connected.split("\n").map((line) => line.split("\t"));
    const idOf = new Map<string | null, string>([
      [null, LOCAL],
      ...pairs.map(([name = "", id = ""]) => [name, id] as const),
    ]);
    const machines: (string | null)[] = [null, ...pairs.map(([name = ""]) => name)];
    let asked = 0;
    const answers = new Map<string, { readonly turn: number; readonly info: HostInfo | undefined }>();
    // Each machine is taken as it answers: one that is slow holds up no other, and an older answer never replaces a newer.
    const read = async (machine: string | null): Promise<void> => {
      const turn = ++asked;
      const info = await readOne(connection, machine);
      const id = idOf.get(machine) ?? LOCAL;
      if (!live || info === "failed" || turn < (answers.get(id)?.turn ?? 0)) return;
      answers.set(id, { turn, info });
      // From what is stored now, so a write another window made since this one loaded is kept, with every answer so far:
      // storage that refuses writes holds none of them.
      const next = new Map(loadKept(core));
      for (const [each, answer] of answers)
        if (answer.info === undefined) next.delete(each);
        else next.set(each, answer.info);
      saveKept(core, next);
      setKept((before) => (before.core === core && sameInfos(before.infos, next) ? before : { core, infos: next }));
    };
    const readAll = (): void => {
      for (const machine of machines) void read(machine);
    };
    readAll();
    const roster = rosterFor(connection);
    const stops = [
      roster.onDoc((on, name) => (name === HOST_INFO_DOC && machines.includes(on) ? void read(on) : undefined)),
      roster.onGap(readAll),
    ];
    return () => {
      live = false;
      for (const stop of stops) stop();
    };
  }, [connection, connected, core]);
  return useMemo(() => {
    const infos = kept.core === core ? kept.infos : loadKept(core);
    return (machine: string | null) => {
      const id = machine === null ? LOCAL : ids.get(machine);
      return id === undefined ? undefined : infos.get(id);
    };
  }, [kept, core, ids]);
}
