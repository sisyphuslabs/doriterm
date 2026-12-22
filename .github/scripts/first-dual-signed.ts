/**
 * The first release signed with both Ed25519 and ML-DSA-65 (#3404), which install.sh names in `MLDSA65_SINCE`: from it on,
 * a release without its ML-DSA-65 signature installs nothing. Only that release's own commit knows the number, so
 * nothing is released until its pull request has set it (release-version.ts, changelog-check.ts).
 */
export const INSTALLER = "apps/host/install/install.sh";

const LINE = /^MLDSA65_SINCE="(.*)"$/m;

/** Why `version` cannot be released with this install.sh text; undefined when it can. */
export function floorProblem(installer: string, version: string): string | undefined {
  const since = LINE.exec(installer)?.[1];
  if (since === undefined) return `${INSTALLER} has no MLDSA65_SINCE line`;
  const release = version.split("-")[0] ?? version;
  if (since === "")
    return `${INSTALLER} does not name the first release signed with both keys: set MLDSA65_SINCE="${release}" in this release's commit`;
  if (!/^\d+\.\d+\.\d+$/.test(since)) return `${INSTALLER}: MLDSA65_SINCE="${since}" is not X.Y.Z`;
  return Bun.semver.order(since, release) > 0
    ? `${INSTALLER}: MLDSA65_SINCE="${since}" is later than ${release}, which is signed with both keys too`
    : undefined;
}
