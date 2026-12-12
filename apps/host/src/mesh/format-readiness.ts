/**
 * Which formats a member has been seen to read, from its own answer over an authenticated session.
 *
 * This is deliberately not a record in the mesh's signed DAG: a member on an older build would refuse an unknown record
 * type and hold anything referring to it as dangling, so a capability announced as a record could not be read by the very
 * build that has to prove support. The answer is kept in this host's state dir (`FormatAnswers`), so a restart does not
 * forget a member that is offline right now.
 */
export interface FormatSupport {
  readonly hostId: string;
  readonly reads?: readonly number[] | undefined;
}

/** `missing` names the machines (by their mesh names) that have not shown they read the format. */
export type Readiness = { readonly kind: "ready" } | { readonly kind: "blocked"; readonly missing: readonly string[] };

export const READY: Readiness = { kind: "ready" };
/** What a host without running sync answers: no machine has shown anything, so a client waits. */
export const NOT_ASKED: Readiness = { kind: "blocked", missing: [] };

/** The mesh-file format a client's admission needs: the kind it carries is what a version-2 reader drops. */
export const CLIENT_ADMISSION_FORMAT = 3;

/**
 * Whether the writer may emit records in `required`, given the current roster and what each member has answered.
 *
 * The roster decides who counts: a member that has left cannot block a write, and a member that has never answered cannot
 * be assumed to support anything. This is the writer-side gate the design requires, because refusing the record on the
 * receiving side is not enough — an older reader rejects the admission and then holds a revoke that references it as
 * dangling, so the revoke is silently not applied.
 */
export function formatReadiness(
  members: readonly string[],
  answers: readonly FormatSupport[],
  required: number,
): Readiness {
  const supported = new Set<string>();
  for (const answer of answers) {
    if (answer.reads?.includes(required) === true) supported.add(answer.hostId);
  }
  const missing = members.filter((hostId) => !supported.has(hostId));
  return missing.length === 0 ? READY : { kind: "blocked", missing };
}

/**
 * What the signed roster itself proves: a machine that admitted a client wrote a record only a reader of
 * `CLIENT_ADMISSION_FORMAT` writes, so it reads that format, online or not. Its own later answer wins over this, so a
 * machine that went back to an older build and said so is counted as what it said (`answers` holds who answered).
 */
export function provenByAdmissions(
  members: readonly { readonly kind?: string | undefined; readonly admitter?: string | undefined }[],
  answers: readonly FormatSupport[],
): readonly FormatSupport[] {
  const answered = new Set(answers.map((answer) => answer.hostId));
  const admitters = new Set<string>();
  for (const member of members) {
    if (member.kind === "client" && member.admitter !== undefined && !answered.has(member.admitter)) {
      admitters.add(member.admitter);
    }
  }
  return [...admitters].map((hostId) => ({ hostId, reads: [CLIENT_ADMISSION_FORMAT] }));
}

/**
 * Why an admission may not be written, or undefined when it may. A machine is never held back: only a client needs the
 * whole cohort to read the new format, because an older member would reject the admission and then hold any later revoke
 * that references it as dangling, so the revoke would silently not apply (design of #942). The reason names the machines
 * that hold it back and what the owner can do, because the device that reads it has nothing else to go on.
 */
export function admissionRefusal(kind: string | undefined, readiness: Readiness): string | undefined {
  if (kind !== "client" || readiness.kind === "ready") return undefined;
  const base = "a client can join once every machine in this mesh reads the new format";
  if (readiness.missing.length === 0) return base;
  const them = readiness.missing.length === 1 ? "it" : "them";
  return `${base}; not heard from yet: ${readiness.missing.join(", ")}. Turn ${them} on with this version, or remove a machine you no longer use in Settings > Machines`;
}
