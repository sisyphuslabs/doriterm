const identifiers = (pre: string): string[] => (pre === "" ? [] : pre.split("."));

/**
 * Semantic-version order on what a release can be named: the numbers, then a release above its prereleases, then the
 * prerelease identifiers one by one, numeric ones by value (beta.9 below beta.10) and below alphanumeric ones.
 */
export function compareVersions(a: string, b: string): number {
  const [aCore = "", aPre = ""] = a.split(/-(.*)/s, 2);
  const [bCore = "", bPre = ""] = b.split(/-(.*)/s, 2);
  const [x, y] = [aCore.split(".").map(Number), bCore.split(".").map(Number)];
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return Math.sign((x[i] ?? 0) - (y[i] ?? 0));
  if (aPre === bPre) return 0;
  if (aPre === "") return 1;
  if (bPre === "") return -1;
  const [ai, bi] = [identifiers(aPre), identifiers(bPre)];
  for (let i = 0; i < Math.max(ai.length, bi.length); i++) {
    const [p, q] = [ai[i], bi[i]];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    if (p === q) continue;
    const [pNum, qNum] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pNum && qNum) return Math.sign(Number(p) - Number(q));
    if (pNum !== qNum) return pNum ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}
