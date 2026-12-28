import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { historyOf, superseded } from "../../.github/scripts/from-zero-superseded.ts";

// #4753: a small dev, oldest first. v1.0.0 is tagged and v1.1.0 is not.
const COMMITS = [
  ["change", "1.0.0"],
  ["another change", "1.0.0"],
  ["the last one before the release", "1.0.0"],
  ["the release", "1.1.0"],
  ["a revert that is the release's new candidate", "1.1.0"],
  ["the version is taken back", "1.0.0"],
] as const;
let repo = "";
const shas: string[] = [];
const git = async (...args: string[]): Promise<string> =>
  (await Bun.$`git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false ${args}`.cwd(repo).text()).trim();

beforeAll(async () => {
  repo = mkdtempSync(join(tmpdir(), "superseded-"));
  await git("init", "-q");
  mkdirSync(join(repo, "apps/desktop"), { recursive: true });
  for (const [message, version] of COMMITS) {
    writeFileSync(join(repo, "apps/desktop/package.json"), JSON.stringify({ version, message }));
    // oxlint-disable-next-line no-await-in-loop -- one commit on the other
    await git("add", "-A");
    // oxlint-disable-next-line no-await-in-loop -- one commit on the other
    await git("commit", "-qm", message);
    // oxlint-disable-next-line no-await-in-loop -- one commit on the other
    shas.push(await git("rev-parse", "HEAD"));
  }
  await git("tag", "v1.0.0", shas[0] ?? "");
});
afterAll(() => rmSync(repo, { recursive: true, force: true }));

/** Which of the runs, by their commit's place, a push of the commit at `head` cancels. */
const cancels = async (head: number, ...runs: number[]): Promise<number[]> => {
  const unfinished = runs.map((place) => ({ id: place, sha: shas[place] ?? "" }));
  return (await superseded(shas[head] ?? "", unfinished, historyOf(repo))).map(({ id }) => id);
};

test("a push cancels the runs of older commits, not its own and not a newer one's", async () => {
  expect(await cancels(1, 0, 1, 2)).toEqual([0]);
  expect(await cancels(2, 0, 1, 2)).toEqual([0, 1]);
});

test("the merge of a release cancels nothing, so the run before it finishes", async () => {
  expect(await cancels(3, 1, 2, 3)).toEqual([]);
});

test("a commit whose version is not tagged keeps its run, whatever branch it came from, until the tag is there", async () => {
  expect(await cancels(4, 2, 3, 4)).toEqual([]);
  expect(await cancels(5, 2, 3, 4)).toEqual([2]);
  await git("tag", "v1.1.0", shas[4] ?? "");
  expect(await cancels(4, 2, 3, 4)).toEqual([2, 3]);
});

test("a run of a commit that is not on dev is left alone", async () => {
  const gone = [{ id: 1, sha: "0123456789012345678901234567890123456789" }];
  expect(await superseded(shas[2] ?? "", gone, historyOf(repo))).toEqual([]);
});
