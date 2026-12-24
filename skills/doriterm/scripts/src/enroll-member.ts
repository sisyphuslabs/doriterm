import { DoritermError, hasCode } from "./errors.ts";
import type { Member, MeshStatus } from "./mesh.ts";

export type MemberWait = {
  readonly status: () => Promise<MeshStatus>;
  readonly sleep: (ms: number) => Promise<unknown>;
  readonly now: () => number;
};

const POLL_MS = 3000;
const LATER = "read mesh.status() later: a member that is still joining appears there";

export const meshNow = async (deps: MemberWait): Promise<MeshStatus | undefined> => {
  try {
    return await deps.status();
  } catch (error) {
    if (hasCode(error, "no_mesh")) return undefined;
    throw error;
  }
};

const UNANSWERED = ["host_timeout", "host_unreachable", "host_failed"];

// While waiting, a status read the host did not answer means "not known yet", not a failed
// enrollment: the remote has already joined, so the wait goes on until its deadline.
const meshOrNotYet = async (
  deps: MemberWait,
): Promise<{ readonly status: MeshStatus | undefined; readonly failure: string | undefined }> => {
  try {
    return { status: await meshNow(deps), failure: undefined };
  } catch (error) {
    if (error instanceof DoritermError && UNANSWERED.includes(error.code))
      return { status: undefined, failure: error.message };
    throw error;
  }
};

const reportedHostId = (stdout: string): string =>
  stdout
    .split("\n")
    .filter((line) => line.startsWith("joined="))
    .map((line) => line.slice("joined=".length).trim())
    .at(-1) ?? "";

const newcomer = (
  mesh: MeshStatus | undefined,
  before: ReadonlySet<string>,
  hostId: string,
): Member | undefined => {
  if (mesh === undefined) return undefined;
  if (hostId !== "") return mesh.members.find((member) => member.hostId === hostId);
  const fresh = mesh.members.filter(
    (member) => !before.has(member.hostId) && member.hostId !== mesh.self,
  );
  if (fresh.length > 1)
    throw new DoritermError(
      "ambiguous",
      `${fresh.length} machines joined the mesh during this enrollment (${fresh.map((member) => member.hostId).join(", ")}), and the remote did not say which one it is`,
      LATER,
    );
  return fresh[0];
};

/**
 * The hostId of the machine the remote step just joined: the one it reported, else the one new
 * member as soon as the mesh lists it; empty when neither told by the deadline. The next
 * enrollment waits for this answer: once it joined its machine too, nothing tells the two apart.
 */
export const joinedHostId = async (
  deps: MemberWait,
  before: ReadonlySet<string>,
  stdout: string,
  deadline: number,
): Promise<string> => {
  const reported = reportedHostId(stdout);
  if (reported !== "") return reported;
  for (;;) {
    const found = newcomer((await meshOrNotYet(deps)).status, before, "")?.hostId;
    if (found !== undefined || deps.now() >= deadline) return found ?? "";
    await deps.sleep(POLL_MS);
  }
};

/**
 * Waits for the machine the remote step joined: the member with the known hostId, else the one
 * member that is new and is not this host. A member still not connected at the deadline is
 * returned as it is; one that never appeared is an error.
 */
export const awaitMember = async (
  deps: MemberWait,
  target: string,
  joined: {
    readonly before: ReadonlySet<string>;
    readonly hostId: string;
    readonly deadline: number;
  },
): Promise<Member> => {
  // The last member seen stays the answer when a later status read is not answered.
  let seen: Member | undefined;
  for (;;) {
    const mesh = await meshOrNotYet(deps);
    const found =
      newcomer(mesh.status, joined.before, joined.hostId) ??
      (mesh.status === undefined ? seen : undefined);
    seen = found;
    if (found?.line === "connected") return found;
    if (deps.now() >= joined.deadline) {
      if (found !== undefined) return found;
      throw new DoritermError(
        "enroll_failed",
        `the remote step on ${target} finished, but ${joined.hostId === "" ? "no new member has" : `member ${joined.hostId} has not`} appeared in this mesh${mesh.failure === undefined ? "" : ` (the last status read failed: ${mesh.failure})`}`,
        LATER,
      );
    }
    await deps.sleep(POLL_MS);
  }
};
