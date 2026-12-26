// The roster as the host's mesh-status answers it, parsed field by field.
import { DoritermError } from "./errors.ts";
import { count, list, rawOf, text } from "./json.ts";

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

export const parseMeshStatus = (reply: unknown): MeshStatus => {
  const raw = rawOf(reply);
  const unreadable = text(raw, "unreadable");
  if (unreadable !== undefined)
    throw new DoritermError(
      "host_unreadable",
      `the host here cannot tell which mesh it is in: ${unreadable}`,
      "repair that file; removing it takes this machine out of its mesh",
    );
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
