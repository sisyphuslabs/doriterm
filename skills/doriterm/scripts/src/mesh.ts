import { join } from "node:path";
import { checkOptions } from "./dialect/refusals.ts";
import { DoritermError, fail } from "./errors.ts";
import type { Control } from "./host.ts";
import { list, rawOf, text, type Raw } from "./json.ts";
import {
  joinFromFile,
  openOffer,
  writeInvite,
  type Invite,
  type Joined,
  holdsLink,
  joinFromToken,
  type Offer,
} from "./mesh-pairing.ts";

import { parseMeshStatus, type Member, type MeshStatus } from "./mesh-status.ts";

export { fingerprintOf, hostIdOf } from "./pairing.ts";
export { parseMeshStatus } from "./mesh-status.ts";
export type { Invite, Joined, Offer } from "./mesh-pairing.ts";
export type InviteOptions = { readonly ttl?: number; readonly scope?: string };

export type { Member, MeshStatus, Revoked } from "./mesh-status.ts";

export type MemberRef = { readonly hostId: string; readonly name: string };
export type RevokePreview = RevokePlan & {
  readonly member: string;
  readonly compromised: boolean;
  readonly expect: readonly string[];
};
export type LeavePreview = {
  readonly clients: readonly MemberRef[];
  readonly expect: readonly string[];
};
export type RevokePlan = {
  readonly written: boolean;
  readonly subjects: readonly MemberRef[];
  readonly clients: readonly MemberRef[];
  readonly reason: string;
  readonly needsYes: boolean;
  /** What the host says about this revoke, its warnings included: show them before asking. */
  readonly lines: readonly string[];
};
/** What a finished leave did: this host is out of the mesh either way. */
export type Left = {
  /** False when this host had no revoke of its own to sign: it was revoked already, or the log is full. */
  readonly signed: boolean;
  readonly members: readonly MemberRef[];
  readonly confirmed: readonly MemberRef[];
  /** Set when no other member has heard of the leave: the command to run on one of them. */
  readonly revokeCommand: string | undefined;
  /** Why this mesh's machines are still in the core's list; undefined once they are gone. */
  readonly machinesKept: string | undefined;
};

export const DEFAULT_RELAY = "https://relay-doriface.omo.dev";

// The host collects confirmations for 30 s before it answers a leave (its PUSH_WITHIN_MS).
const LEAVE_TIMEOUT_MS = 60_000;

// The host answers null to every mesh request while it is in no mesh.
const inMesh = (reply: unknown): Raw => {
  if (reply === null) {
    throw new DoritermError(
      "no_mesh",
      "this host is in no mesh yet",
      "start one with mesh.invite(file), or join one with mesh.join(file)",
    );
  }
  return rawOf(reply);
};

const refs = (value: unknown): readonly MemberRef[] =>
  list(rawOf({ value }), "value").map((entry) => ({
    hostId: text(rawOf(entry), "hostId") ?? "",
    name: text(rawOf(entry), "name") ?? "",
  }));

export const meshApi = (control: Control, stateDir: () => string, relay = DEFAULT_RELAY) => {
  const status = async (): Promise<MeshStatus> => {
    return parseMeshStatus(inMesh(await control({ op: "mesh-status" })));
  };
  const checkInvite = (options: InviteOptions): void => {
    checkOptions(fail, "mesh.invite", options, ["ttl", "scope"]);
    const { ttl, scope } = options;
    if (ttl !== undefined && (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 600_000))
      throw new DoritermError(
        "usage",
        "invite ttl must be between 1 and 600000 milliseconds",
        "omit ttl for the 10-minute default",
      );
    if (scope !== undefined && (scope === "" || scope.length > 128))
      throw new DoritermError(
        "usage",
        "invite scope must be 1 to 128 characters",
        "use a short capability label",
      );
  };
  // The host holds one offer at a time and a new one voids it, so the next opens only after `use`
  // is done with the last.
  let turn: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(step: () => Promise<T>): Promise<T> => {
    const next = turn.then(step);
    turn = next.catch(() => undefined);
    return next;
  };
  const open = (state: string, options: InviteOptions, file?: string): Promise<Offer> =>
    openOffer(control, state, relay, {
      ...(options.ttl === undefined ? {} : { ttlMs: options.ttl }),
      ...(options.scope === undefined ? {} : { scope: options.scope }),
      ...(file === undefined ? {} : { file }),
    });
  const offered = <T>(use: (offer: Offer) => T | Promise<T>): Promise<T> =>
    inTurn(async () => use(await open(stateDir(), {})));
  const revokeRequest = (member: string, options: { readonly compromised?: boolean }): Raw => ({
    op: "mesh-revoke",
    member,
    compromised: options.compromised === true,
    yes: true,
  });
  const plan = (reply: unknown): RevokePlan => {
    const raw = inMesh(reply);
    return {
      written: raw["written"] === true,
      subjects: refs(raw["subjects"]),
      clients: refs(raw["clients"]),
      reason: text(raw, "reason") ?? "",
      needsYes: raw["needsYes"] === true,
      lines: list(raw, "lines").filter((line) => typeof line === "string"),
    };
  };
  const memberNamed = async (wanted: string): Promise<Member> => {
    const { members } = await status();
    // As the host decides it: an exact hostId wins over another member's name.
    const exact = members.filter((member) => member.hostId === wanted);
    const [hit, ...others] =
      exact.length > 0 ? exact : members.filter((member) => member.name === wanted);
    if (hit === undefined) {
      throw new DoritermError(
        "missing",
        `no mesh member named '${wanted}'`,
        `members: ${members.map((member) => member.name || member.hostId).join(", ")}`,
      );
    }
    if (others.length > 0)
      throw new DoritermError(
        "ambiguous",
        `${others.length + 1} members are named '${wanted}'; use the hostId`,
        `their hostIds: ${[hit, ...others].map((member) => member.hostId).join(", ")}`,
      );
    return hit;
  };
  function invite(file: string, options?: InviteOptions): Promise<Invite>;
  function invite(options?: InviteOptions): Promise<Invite>;
  /** Writes an invite to `file`, a new one in the host's state dir, or to one it names there; the link is never returned. */
  async function invite(given?: string | InviteOptions, more: InviteOptions = {}): Promise<Invite> {
    const options = typeof given === "string" ? more : (given ?? {});
    checkInvite(options);
    return inTurn(async () => {
      const state = stateDir();
      const file = typeof given === "string" ? given : join(state, `invite-${crypto.randomUUID()}`);
      return writeInvite((at) => open(state, options, at), state, file);
    });
  }
  return {
    status,
    offered,
    member: memberNamed,
    invite,
    join: (fileOrToken: string): Promise<Joined> =>
      holdsLink(fileOrToken)
        ? joinFromToken(control, fileOrToken)
        : joinFromFile(control, fileOrToken),
    previewRevoke: async (
      member: string,
      options: { readonly compromised?: boolean } = {},
    ): Promise<RevokePreview> => {
      checkOptions(fail, "mesh.previewRevoke", options, ["compromised"]);
      // The host refuses an unknown name as host_refused; the roster answers it as member does.
      await memberNamed(member);
      const shown = plan(await control({ ...revokeRequest(member, options), preview: true }));
      const expect = [...shown.subjects, ...shown.clients].map((subject) => subject.hostId);
      return { ...shown, member, compromised: options.compromised === true, expect };
    },
    revoke: async (approved: RevokePreview): Promise<RevokePlan> => {
      const done = plan(
        await control({
          ...revokeRequest(approved.member, approved),
          preview: false,
          expect: approved.expect,
        }),
      );
      if (!done.written)
        throw new DoritermError(
          "not_written",
          "the host did not write the approved revoke",
          "read mesh.status(), then preview the revoke again and approve that preview",
        );
      return done;
    },
    rename: async (member: string, name: string) =>
      inMesh(await control({ op: "mesh-rename", member, name })),
    previewLeave: async (): Promise<LeavePreview> => {
      const clients = refs(inMesh(await control({ op: "mesh-leave", preview: true }))["clients"]);
      return { clients, expect: clients.map((client) => client.hostId) };
    },
    leave: async (approved: LeavePreview): Promise<Left> => {
      const request = { op: "mesh-leave", preview: false, expect: approved.expect };
      const left = inMesh(await control(request, LEAVE_TIMEOUT_MS));
      return {
        signed: left["signed"] === true,
        members: refs(left["members"]),
        confirmed: refs(left["confirmed"]),
        revokeCommand: text(left, "revokeCommand"),
        machinesKept: text(left, "machinesKept"),
      };
    },
  };
};
