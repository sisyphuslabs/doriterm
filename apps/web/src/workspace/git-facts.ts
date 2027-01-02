import type { HcConnection } from "@doriface/client";
import {
  GIT_FACTS_DOC,
  type GitFacts,
  type GitFactsDoc,
  type MachineView,
  meetsHcFloor,
  parseGitFacts,
} from "@doriface/protocol";
import type { SpaceGit } from "@doriface/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { pollWhileVisible } from "../connection/poll-while-visible.ts";
import type { Roster } from "../roster/roster.ts";
import { rosterFor } from "../roster/rosters.ts";

/**
 * How often a machine that sends no `doc` events is read, and a failed read is read again. The page reads a machine whose
 * events it does not hear every 5 s, as it always did; a machine whose events it hears is read when one names its facts.
 */
const READ_MS = 5_000;

/**
 * How many reads in a row one machine may fail and still keep its last document: at one every 5 s, 15 rounds are the
 * 75 s this page holds a redialing line as connected (#904), so the facts outlast a redial blip (#913) and no longer. A
 * failure that persists past it, such as an RPC error on one machine's call while its line is up, drops the stale branch
 * and diff facts instead of showing them for as long as the machine reads connected (#1165).
 */
export const FAILED_ROUNDS_KEPT = 15;

/** A directory's git facts on a machine (undefined for this one), when its host wrote them. */
export type GitFactsOf = (machine: string | undefined, dir: string) => GitFacts | undefined;

/** What a space row says about its git state: nothing on its default branch, in sync and clean. */
export function shownGit(facts: GitFacts | undefined): SpaceGit | undefined {
  if (facts === undefined) return undefined;
  const { branch, detached, onDefault, ahead, behind, dirty } = facts;
  if (!detached && !dirty && ahead === 0 && behind === 0 && onDefault) return undefined;
  const git = { detached, ahead, behind, dirty };
  return branch === undefined ? git : { branch, ...git };
}

/** One machine's read: the document it holds (undefined when it has none), or "failed" when it could not be asked. */
export type FactsRead = readonly [machine: string, read: GitFactsDoc | undefined | "failed"];

/** The documents after a round of reads, and each machine's run of failed reads in a row. */
export interface FactsRounds {
  readonly docs: ReadonlyMap<string, GitFactsDoc>;
  readonly misses: ReadonlyMap<string, number>;
}

/**
 * The round after `reads`. A read that could not be made (a mesh line redialing, held as connected by the grace from
 * #904) keeps the machine's last document, as the layout documents keep theirs, so its rows do not lose their git facts
 * for a blip (#913), but only for a run of failed rounds, so a failure that outlasts the grace drops them (#1165). A
 * machine that answers with no document has none, and one no longer asked (gone from the list, or offline past the
 * grace) is dropped.
 */
export function nextDocs(
  before: ReadonlyMap<string, GitFactsDoc>,
  misses: ReadonlyMap<string, number>,
  reads: readonly FactsRead[],
): FactsRounds {
  const docs = new Map<string, GitFactsDoc>();
  const nextMisses = new Map<string, number>();
  for (const [machine, read] of reads) {
    if (read !== "failed") {
      if (read !== undefined) docs.set(machine, read);
      continue;
    }
    const doc = before.get(machine);
    const missed = (misses.get(machine) ?? 0) + 1;
    if (doc === undefined || missed > FAILED_ROUNDS_KEPT) continue;
    docs.set(machine, doc);
    nextMisses.set(machine, missed);
  }
  return { docs, misses: nextMisses };
}

/** The same as `nextDocs` for one machine's read, leaving every other machine's document and run of failures as they are. */
export function settleRead(before: FactsRounds, read: FactsRead): FactsRounds {
  const [machine] = read;
  const one = nextDocs(before.docs, before.misses, [read]);
  const docs = new Map(before.docs);
  const misses = new Map(before.misses);
  const doc = one.docs.get(machine);
  if (doc === undefined) docs.delete(machine);
  else docs.set(machine, doc);
  const count = one.misses.get(machine);
  if (count === undefined) misses.delete(machine);
  else misses.set(machine, count);
  return { docs, misses };
}

/**
 * Whether a machine on this hc version sends `doc` events for its own documents to this page. The schema that defines
 * them is hc 0.1.17 (the floor doriface works with); an unknown version gets the poll, as an older one would.
 */
export function sendsDocEvents(version: string | undefined): boolean {
  return version !== undefined && version !== "" && meetsHcFloor(version);
}

/** One document this page reads: the local core (`key` "") or a connected machine, and whether its events are heard. */
export interface GitFactsWatch {
  readonly key: string;
  /** The machine to ask (`on`); undefined for this core. */
  readonly on: string | undefined;
  readonly events: boolean;
}

/** The cores to read, this one first. A core that lacks the `events` feature sends no document events to read by. */
export function watchesOf(machines: readonly MachineView[], localEvents: boolean): readonly GitFactsWatch[] {
  const remote = machines
    .filter((machine) => machine.state === "connected" || machine.state === "reconnecting")
    .map((machine) => ({ key: machine.name, on: machine.name, events: sendsDocEvents(machine.version) }));
  return [{ key: "", on: undefined, events: localEvents }, ...remote];
}

/** Keeps only the documents of cores still watched; the rest are no longer shown. */
function pruned(rounds: FactsRounds, keys: ReadonlySet<string>): FactsRounds {
  const docs = new Map([...rounds.docs].filter(([key]) => keys.has(key)));
  const misses = new Map([...rounds.misses].filter(([key]) => keys.has(key)));
  return { docs, misses };
}

const EMPTY: FactsRounds = { docs: new Map(), misses: new Map() };

/**
 * What a row could show of these documents: a folder `shownGit` says nothing about is not in it. One that no row stands
 * for now is, since the rows come from the layouts, which this hook does not know.
 */
const shownOf = ({ docs }: FactsRounds): string =>
  JSON.stringify(
    [...docs].flatMap(([machine, { dirs }]) =>
      Object.entries(dirs).flatMap(([dir, facts]) => {
        const shown = shownGit(facts);
        return shown === undefined ? [] : [[machine, dir, shown]];
      }),
    ),
  );

/** Each change draws the whole workspace, so one that no row shows is none (#5332). */
const showsTheSame = (a: FactsRounds, b: FactsRounds): boolean => shownOf(a) === shownOf(b);

/**
 * The documents each connected machine's doriface-host (and this machine's) wrote. Read when the page opens, when a core
 * joins, after a gap in the roster's feed, and on each `doc` event that names the git facts of a core whose events are
 * heard. A core whose events are not heard (an older hc, or no feed open now) is read every 5 s while the page can be
 * seen, as before; so is a core whose last read failed, until it answers or its run of failures ends (#1165). An event
 * that lands while the page is hidden is read when it comes back into view.
 */
export function useGitFacts(connection: HcConnection, machines: readonly MachineView[]): GitFactsOf {
  const localEvents = connection.features.has("events");
  const watched = watchesOf(machines, localEvents);
  const plan = JSON.stringify(watched);
  const [rounds, setRounds] = useState<FactsRounds>(EMPTY);
  const held = useRef<FactsRounds>(EMPTY);
  useEffect(() => {
    const watches = JSON.parse(plan) as GitFactsWatch[];
    const keys = new Set(watches.map((watch) => watch.key));
    const roster: Roster = rosterFor(connection);
    let live = true;
    // Reads started and results applied, per core: a result older than the one applied for its core is dropped.
    const started = new Map<string, number>();
    const applied = new Map<string, number>();
    // Cores whose last read failed: read again each round until one answers.
    const failing = new Set<string>();
    // Cores whose event landed while the page was hidden (or a gap did): read when the page can be seen.
    let owed = new Set(keys);

    const commit = (read: FactsRead): void => {
      if (!live) return;
      const before = held.current;
      held.current = settleRead(before, read);
      if (!showsTheSame(before, held.current)) setRounds(held.current);
    };
    const readOne = async (watch: GitFactsWatch): Promise<void> => {
      const round = (started.get(watch.key) ?? 0) + 1;
      started.set(watch.key, round);
      const read: FactsRead = await connection
        .call("doc.get", watch.on === undefined ? { name: GIT_FACTS_DOC } : { name: GIT_FACTS_DOC, on: watch.on })
        .then((doc): FactsRead => [watch.key, parseGitFacts(doc.value)])
        .catch((): FactsRead => [watch.key, "failed"]);
      // A newer start alone must not starve reads that consistently take longer than the polling interval.
      if (!live || round <= (applied.get(watch.key) ?? 0)) return;
      applied.set(watch.key, round);
      if (read[1] === "failed") failing.add(watch.key);
      else failing.delete(watch.key);
      commit(read);
    };
    const readAll = (): void => {
      owed = new Set();
      for (const watch of watches) void readOne(watch);
    };
    const visible = (): boolean => typeof document === "undefined" || document.visibilityState !== "hidden";

    const before = held.current;
    held.current = pruned(before, keys);
    if (!showsTheSame(before, held.current)) setRounds(held.current);
    // Holds the roster's feed open, as the surfaces that read its documents do, so its events arrive here.
    const stopFeed = roster.subscribe(() => undefined);
    const stops = [
      roster.onGap(() => (visible() ? readAll() : (owed = new Set(keys)))),
      roster.onDoc((machine, name) => {
        if (name !== GIT_FACTS_DOC) return;
        const key = machine ?? "";
        const watch = watches.find((each) => each.key === key);
        if (watch === undefined || !watch.events) return;
        if (!visible()) owed.add(key);
        else void readOne(watch);
      }),
    ];
    // The first call reads every core; later ones read the cores owed, polled or failing.
    let first = true;
    const stopPoll = pollWhileVisible(() => {
      if (first) {
        first = false;
        readAll();
        return;
      }
      for (const watch of watches) {
        if (owed.has(watch.key) || !watch.events || !roster.hears || failing.has(watch.key)) void readOne(watch);
      }
      owed = new Set();
    }, READ_MS);

    return () => {
      live = false;
      stopPoll();
      for (const stop of stops) stop();
      stopFeed();
    };
  }, [connection, plan]);
  return useCallback((machine, dir) => held.current.docs.get(machine ?? "")?.dirs[dir], [rounds]);
}
