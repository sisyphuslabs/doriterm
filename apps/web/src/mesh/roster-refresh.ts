import { JOINER_EXPECTS, MeshLines, byDeadline } from "@doriface/mesh/join";
import { type BrowserIdentity, loadBrowserIdentity } from "../mesh/identity.ts";
import { connectionStore } from "../connection/store.ts";
import type { MemberTarget } from "../connection/settings.ts";
import { deviceStore } from "../storage/idb.ts";
import { deviceName } from "../pair/device-name.ts";
import { AdmissionEnded, ASKING, admissionOf, setAdmission } from "./admission.ts";
import { DEFAULT_SLOT, slotKeys } from "./identity-slots.ts";
import { openRosterSession } from "./join.ts";
import { enrollFor } from "./join-claim.ts";
import { forgetMembership } from "./membership-lifecycle.ts";
import { inViewSlot, membershipBundle, prepareMembership } from "./membership-state.ts";
import type { MembershipStore } from "./membership.ts";
import { exchangeRoster, type RosterContext } from "./roster-client.ts";
import { meshNameOf } from "./member-name.ts";
import { docCallsOf, thisComputerTalk } from "./this-computer.ts";

const tried = new WeakSet<object>();
/** When each settling machine was last asked for the roster. */
const asked = new Map<string, number>();
const SETTLING_ASK_MS = 60_000;
/** After an admission that did not take this browser in, the next try: 5 s, 30 s, 2 min, then every 10 min. */
export const ADMIT_RETRY_MS: readonly number[] = [5_000, 30_000, 120_000, 600_000];

async function nameForBrowser(bundle: MembershipStore): Promise<string> {
  const name = bundle.snapshot().self?.name ?? (await deviceStore.get("mesh.browser-name"));
  return typeof name === "string" ? name : meshNameOf(deviceName());
}

type Entry = ReturnType<typeof connectionStore.entries>[number];

/** What a roster conversation needs from the page; the tests replace it to see which identity each one runs as. */
export interface RosterDeps {
  readonly prepare: (slot: string) => Promise<MembershipStore>;
  readonly identity: (slot: string) => Promise<BrowserIdentity>;
  readonly talk: (member: MemberTarget, context: RosterContext) => Promise<void>;
  readonly forget: (slot: string) => Promise<void>;
  readonly bundle: (slot: string) => MembershipStore | undefined;
  /** Enrolls a store that holds no mesh before a roster may take it in (`enrollFor`); undefined when it may not. */
  readonly enroll: (bundle: MembershipStore) => Promise<(() => Promise<void>) | undefined>;
  /** The name this browser gives a machine it asks (`nameForBrowser`). */
  readonly name: (bundle: MembershipStore) => Promise<string>;
  /** How many admissions one session asks for; unbounded when absent, as a paired machine keeps asking (#3069). */
  readonly attempts?: number;
}

async function talkTo(member: MemberTarget, context: RosterContext): Promise<void> {
  const relayUrl = context.relayUrl ?? connectionStore.settings.relayUrl;
  const secure = await openRosterSession({ ...member, relayUrl }, context.identity);
  const lines = new MeshLines(secure, JOINER_EXPECTS);
  try {
    const late =
      context.action === "leave"
        ? "The machine did not confirm leaving in time."
        : "The roster did not arrive in time.";
    await byDeadline(exchangeRoster(lines, context), Date.now() + 30_000, late);
  } finally {
    lines.close(1000, "roster complete");
  }
}

export const BROWSER_ROSTER: RosterDeps = {
  prepare: prepareMembership,
  // Through `slotKeys`: an enrolled identity is only read here, never created again (review of #2890).
  identity: (slot) => loadBrowserIdentity(slotKeys(deviceStore, slot)),
  talk: talkTo,
  forget: (slot) => forgetMembership(slot),
  bundle: membershipBundle,
  enroll: enrollFor,
  name: nameForBrowser,
};

/** A machine learned from a mesh is asked as that mesh's member, with the keys that mesh knows; a paired one as before. */
export async function refreshFrom(
  entry: Entry,
  claimed: (bundle: MembershipStore) => boolean,
  deps: RosterDeps = BROWSER_ROSTER,
): Promise<void> {
  const slot = entry.target.keySlot ?? DEFAULT_SLOT;
  const bundle = await deps.prepare(slot);
  if (!claimed(bundle)) return;
  // A roster that would take this browser in is an enrollment, made before the keys are loaded for it.
  const finish = bundle.snapshot().phase === "empty" ? await deps.enroll(bundle) : async () => undefined;
  if (finish === undefined) return;
  try {
    const identity = await deps.identity(slot);
    await deps.talk(entry.target, {
      identity,
      bundle,
      source: entry.target,
      relayUrl: connectionStore.settings.relayUrl,
      name: await deps.name(bundle),
      action: "refresh",
    });
  } finally {
    await finish();
  }
}

/** Runs `run` after `ms`; returns what cancels it. */
export type Wait = (ms: number, run: () => void) => () => void;
const timer: Wait = (ms, run) => {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
};

/** One open session to a machine, and whether it is still the open one. */
export interface OpenSession {
  readonly entry: Entry;
  readonly session: object;
  readonly live: () => boolean;
}

export interface Following {
  readonly stop: () => void;
  /** Settles once nothing more is asked on this session: the browser is in, the session closed, or it was stopped. */
  readonly done: Promise<void>;
}

/**
 * One open session's roster conversation. A member refreshes once, as before (`claimRefresh`). A browser the machine has
 * not taken in yet (an owner-paired device whose identity holds no mesh, a legacy one included) is admitted on that
 * session and asked again on `ADMIT_RETRY_MS` while the session stays open, never only on the next reconnect; where it
 * stands is published (`admission.ts`), so a connected device shows that it is being added, or the machine's reason it
 * is not yet, instead of being told to join (#3069). A refusal that asking again cannot change (`AdmissionEnded`), or
 * the deps' `attempts` spent, ends the asking with the reason left on show: never a loop.
 */
export function followSession(open: OpenSession, deps: RosterDeps = BROWSER_ROSTER, wait: Wait = timer): Following {
  const { entry, session, live } = open;
  const hostId = entry.target.hostId;
  const slot = entry.target.keySlot ?? DEFAULT_SLOT;
  const done = Promise.withResolvers<void>();
  let tries = 0;
  let stopped = false;
  let cancel: (() => void) | undefined;
  const run = async (): Promise<void> => {
    const attempt: { admitting: boolean; ended: boolean } = { admitting: false, ended: false };
    try {
      await refreshFrom(
        entry,
        (bundle) => {
          if (stopped || !live()) return false;
          if (bundle.snapshot().phase !== "empty") return tries === 0 && bundle.claimRefresh(hostId, session);
          attempt.admitting = true;
          if (admissionOf(hostId) === undefined) setAdmission(hostId, ASKING);
          return true;
        },
        deps,
      );
    } catch (error) {
      if (attempt.admitting) setAdmission(hostId, { kind: "refused", reason: messageOf(error) });
      attempt.ended = error instanceof AdmissionEnded;
    }
    tries += 1;
    const out = attempt.admitting && !stopped && live() && deps.bundle(slot)?.snapshot().phase === "empty";
    const spent = attempt.ended || (deps.attempts !== undefined && tries >= deps.attempts);
    if (!out || spent) {
      if (attempt.admitting && !out) setAdmission(hostId, undefined);
      return done.resolve();
    }
    const last = ADMIT_RETRY_MS.length - 1;
    cancel = wait(ADMIT_RETRY_MS[Math.min(tries - 1, last)] ?? ADMIT_RETRY_MS[last] ?? 600_000, () => void run());
  };
  void run();
  return {
    stop: () => {
      stopped = true;
      cancel?.();
      done.resolve();
    },
    done: done.promise,
  };
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** How many times one loopback session asks its own host to take the desktop app in before it shows why it stopped. */
export const THIS_COMPUTER_ATTEMPTS = ADMIT_RETRY_MS.length;

/** The connections a page follows: the app's store, or a test's. */
export type Sessions = Pick<typeof connectionStore, "entries" | "subscribe">;

/** This computer's host, recorded on the loopback selection once known, so the vault and Settings name it (#3069). */
function adoptThisComputer(hostId: string): void {
  const { mode, hostId: selected } = connectionStore.settings;
  if (mode === "loopback" && selected !== hostId) connectionStore.edit({ hostId, hostKey: "", directUrl: "" });
}

/**
 * A browser page's roster deps: none for a loopback session (a page served by a host for local development), which is
 * no member's way in and is left as it always was; the ordinary roster for every other session.
 */
export const browserSessionDeps = (entry: Entry): RosterDeps | undefined =>
  entry.state.phase === "open" && entry.state.path === "loopback" ? undefined : BROWSER_ROSTER;

/**
 * The desktop app's roster deps (only the desktop shell's boot uses them, `main.tsx`). Its loopback session to its own
 * computer's host carries no device key, so its admission and refresh go through that host's documents instead
 * (`this-computer.ts`).
 */
export function desktopSessionDeps(entry: Entry): RosterDeps {
  const { state } = entry;
  if (state.phase !== "open" || state.path !== "loopback") return BROWSER_ROSTER;
  const talk = thisComputerTalk({ calls: docCallsOf(state.connection), refresh: talkTo, adopt: adoptThisComputer });
  return { ...BROWSER_ROSTER, talk, attempts: THIS_COMPUTER_ATTEMPTS };
}

const isOpen = (sessions: Sessions, hostId: string, session: object): boolean =>
  sessions
    .entries()
    .some(
      (entry) => entry.target.hostId === hostId && entry.state.phase === "open" && entry.state.connection === session,
    );

/**
 * Every open session gets its roster conversation (`followSession`); older hosts leave the existing roster untouched. A
 * machine that keeps refusing this browser while it is settling is asked too, at most once a minute: a machine that
 * removed the browser still serves it the records up to that removal on the roster stream, and that refresh is how the
 * browser learns it was removed (design 10.3). A machine that has not learned the browser yet refuses the session.
 * `depsFor` picks each session's roster, or none to leave it alone: the desktop shell passes `desktopSessionDeps`, so its
 * loopback session to its own computer's host takes the app into that mesh.
 */
export function followRoster(
  sessions: Sessions = connectionStore,
  depsFor: (entry: Entry) => RosterDeps | undefined = browserSessionDeps,
): () => void {
  let stopped = false;
  const following = new Map<object, Following>();
  const read = (): void => {
    for (const [session, follow] of following) {
      if (sessions.entries().some((entry) => entry.state.phase === "open" && entry.state.connection === session))
        continue;
      follow.stop();
      following.delete(session);
    }
    for (const entry of sessions.entries()) {
      const { state } = entry;
      if (state.phase === "failed" && state.settling === true) {
        const hostId = entry.target.hostId;
        const now = Date.now();
        if (now - (asked.get(hostId) ?? 0) < SETTLING_ASK_MS) continue;
        asked.set(hostId, now);
        // A refusal here is the expected answer of a machine that does not know this browser; it is asked again in a minute.
        void refreshFrom(entry, (bundle) => !stopped && bundle.snapshot().phase === "joined").catch(() => undefined);
        continue;
      }
      if (state.phase !== "open" || tried.has(state.connection)) continue;
      const deps = depsFor(entry);
      if (deps === undefined) continue;
      const session = state.connection;
      tried.add(session);
      const hostId = entry.target.hostId;
      const live = (): boolean => !stopped && isOpen(sessions, hostId, session);
      following.set(session, followSession({ entry, session, live }, deps));
    }
  };
  const off = sessions.subscribe(read);
  read();
  return () => {
    stopped = true;
    off();
    for (const follow of following.values()) follow.stop();
    following.clear();
  };
}

/**
 * Leaves one mesh (the one in view) through any of its online machines, as that mesh's own identity, and forgets that
 * mesh only after the verified revoke arrives; every other mesh this browser holds stays.
 */
export async function leaveMembership(
  slot: string = inViewSlot(),
  entries: readonly Entry[] = connectionStore.entries(),
  deps: RosterDeps = BROWSER_ROSTER,
): Promise<void> {
  const bundle = deps.bundle(slot);
  if (bundle === undefined || bundle.snapshot().phase !== "joined") throw new Error("This browser is not in a mesh.");
  const target = entries.find(
    (entry) =>
      entry.state.phase === "open" &&
      bundle.snapshot().machines.some((member) => member.hostId === entry.target.hostId),
  );
  if (target === undefined) throw new Error("No machine is reachable. You can forget this mesh here.");
  await deps.talk(target.target, {
    identity: await deps.identity(slot),
    bundle,
    source: target.target,
    name: await deps.name(bundle),
    action: "leave",
  });
  await deps.forget(slot);
}
