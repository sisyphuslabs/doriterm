import { DoritermError } from "./errors.ts";
import type { Control } from "./host.ts";
import { count, list, rawOf, text, type Raw } from "./json.ts";
import {
  joinFromFile,
  openOffer,
  writeInvite,
  type Invite,
  type Joined,
  type OneLineInvite,
  holdsLink,
  joinFromToken,
  type Offer,
  oneLineInvite,
} from "./mesh-pairing.ts";

export { fingerprintOf, hostIdOf } from "./pairing.ts";
export type { Invite, Joined, OneLineInvite, Offer } from "./mesh-pairing.ts";
export type InviteOptions = { readonly ttl?: number; readonly scope?: string };

export type Member = {
  readonly hostId: string;
  readonly name: string;
  readonly fingerprint: string;
  readonly admittedBy: string | undefined;
  readonly line: string;
  readonly lineReason: string | undefined;
  readonly lastSync: string | undefined;
  readonly owed: number;
  readonly self: boolean;
};
export type Revoked = {
  readonly hostId: string;
  readonly name: string;
  readonly reason: string;
  readonly at: string;
};
export type MeshStatus = {
  readonly meshId: string;
  readonly self: string;
  readonly sync: string;
  readonly members: readonly Member[];
  readonly revoked: readonly Revoked[];
  readonly pending: number;
};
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
};

export const DEFAULT_RELAY = "https://relay-doriface.omo.dev";

export const parseMeshStatus = (reply: unknown): MeshStatus => {
  const raw = rawOf(reply);
  const [meshId, self] = [text(raw, "meshId"), text(raw, "self")];
  if (meshId === undefined || self === undefined)
    throw new DoritermError("bad_reply", "mesh-status had no meshId or self", HOST_SKEW);
  const members = list(raw, "members").map(rawOf);
  const names = new Map(
    members.map((member) => [text(member, "hostId") ?? "", text(member, "name") ?? ""]),
  );
  return {
    meshId,
    self,
    sync: text(raw, "sync") ?? "unknown",
    members: members.map((member) => {
      const hostId = text(member, "hostId") ?? "";
      const admitter = text(member, "admittedBy");
      return {
        hostId,
        name: text(member, "name") ?? "",
        fingerprint: text(member, "fingerprint") ?? "",
        admittedBy: admitter === undefined ? undefined : nameOr(names, admitter),
        line: text(member, "line") ?? "unknown",
        lineReason: text(member, "lineReason"),
        lastSync: text(member, "lastSync"),
        owed: count(member, "owed") ?? 0,
        self: hostId === self,
      };
    }),
    revoked: list(raw, "revoked").map((entry) => {
      const gone = rawOf(entry);
      return {
        hostId: text(gone, "hostId") ?? "",
        name: text(gone, "name") ?? "",
        reason: text(gone, "reason") ?? "",
        at: text(gone, "at") ?? "",
      };
    }),
    pending: list(raw, "pending").length,
  };
};

const nameOr = (names: ReadonlyMap<string, string>, hostId: string): string => {
  const name = names.get(hostId);
  return name === undefined || name === "" ? hostId : name;
};

const HOST_SKEW = "check that the Doriterm host and this skill are both current, then report it";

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
  const offer = (options: InviteOptions = {}): Promise<Offer> =>
    openOffer(control, stateDir(), relay, {
      ...(options.ttl === undefined ? {} : { ttlMs: options.ttl }),
      ...(options.scope === undefined ? {} : { scope: options.scope }),
    });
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
    };
  };
  const memberNamed = async (wanted: string): Promise<Member> => {
    const { members } = await status();
    const [hit, ...others] = members.filter(
      (member) => member.name === wanted || member.hostId === wanted,
    );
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
  function invite(file: string): Promise<Invite>;
  function invite(options?: InviteOptions): Promise<OneLineInvite>;
  function invite(fileOrOptions?: string | InviteOptions): Promise<Invite | OneLineInvite> {
    if (typeof fileOrOptions === "string") return writeInvite(() => offer(), fileOrOptions);
    const ttl = fileOrOptions?.ttl;
    if (ttl !== undefined && (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 600_000))
      throw new DoritermError(
        "usage",
        "invite ttl must be between 1 and 600000 milliseconds",
        "omit ttl for the 10-minute default",
      );
    if (
      fileOrOptions?.scope !== undefined &&
      (fileOrOptions.scope === "" || fileOrOptions.scope.length > 128)
    )
      throw new DoritermError(
        "usage",
        "invite scope must be 1 to 128 characters",
        "use a short capability label",
      );
    return oneLineInvite(() => offer(fileOrOptions));
  }
  return {
    status,
    offer,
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
    leave: async (approved: LeavePreview) => {
      const left = inMesh(
        await control({ op: "mesh-leave", preview: false, expect: approved.expect }),
      );
      if (left["signed"] !== true)
        throw new DoritermError(
          "not_written",
          "this host signed no leave: it is not a member",
          "mesh.status() shows which mesh, if any, this host is in",
        );
      return left;
    },
  };
};
