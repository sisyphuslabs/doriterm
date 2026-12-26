/** Which way a figure improves. */
export type Better = "lower" | "higher";

export interface Figure {
  readonly path: string;
  readonly unit: string;
  readonly better: Better;
  readonly value: number;
}

/** One round of one step: what each build measured. `again` is the `after` build once more. */
export interface Round {
  readonly before: readonly Figure[];
  readonly after: readonly Figure[];
  readonly again: readonly Figure[];
}

/** Below this many rounds five of six cannot be told from chance. */
export const MIN_ROUNDS = 6;
const AGREEING = 5 / 6;
const NOISE_FACTOR = 2;

export function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (index: number): number => sorted[index] ?? Number.NaN;
  return (at(Math.floor((sorted.length - 1) / 2)) + at(Math.floor(sorted.length / 2))) / 2;
}

/** The usual size of the differences between two runs of one build: their signs would cancel out in a plain median. */
const usualSize = (noise: readonly number[]): number => median(noise.map(Math.abs));

export type Verdict = "better" | "worse" | "no difference shown" | "too few rounds";

/**
 * The rule, fixed before anything was measured: at least five of six rounds point the same way, and the median
 * difference is more than twice the usual size of the one between two runs of the same build.
 */
export function judge(differences: readonly number[], noise: readonly number[], better: Better): Verdict {
  if (differences.length < MIN_ROUNDS) return "too few rounds";
  const change = median(differences);
  const agreeing = differences.filter((difference) => Math.sign(difference) === Math.sign(change)).length;
  const counts =
    change !== 0 && agreeing >= differences.length * AGREEING && Math.abs(change) > NOISE_FACTOR * usualSize(noise);
  if (!counts) return "no difference shown";
  return change < 0 === (better === "lower") ? "better" : "worse";
}

const minus = (a: readonly number[], b: readonly number[]): number[] => a.map((value, at) => value - (b[at] ?? 0));
const cell = (value: number): string => (Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1));

/** One line per path; a path any round of a build lacks is an error, never a shorter series. */
export function renderRounds(rounds: readonly Round[]): string[] {
  const [first] = rounds;
  if (first === undefined) return [];
  return first.before.map(({ path, unit, better }) => {
    const series = (side: keyof Round): number[] =>
      rounds.map((round) => {
        const figure = round[side].find((candidate) => candidate.path === path);
        if (figure === undefined) throw new Error(`a round has no ${side} figure for ${path}`);
        return figure.value;
      });
    const [before, after, again] = [series("before"), series("after"), series("again")];
    const [change, noise] = [minus(after, before), minus(again, after)];
    const cells = [path, unit, cell(median(before)), cell(median(after)), cell(median(change)), cell(usualSize(noise))];
    return `| ${cells.join(" | ")} | ${rounds.length} | ${judge(change, noise, better)} |`;
  });
}

export const TABLE_HEAD = [
  "| Path | Unit | Before | After | Change | Same build twice | Rounds | Verdict |",
  "|---|---|---:|---:|---:|---:|---:|---|",
];
