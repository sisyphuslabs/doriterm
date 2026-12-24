import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { attach, download, type Draft } from "../../.github/scripts/draft-asset.ts";

const SUMS = new TextEncoder().encode("abc  file\n");
const DIGEST = `sha256:${new Bun.CryptoHasher("sha256").update(SUMS).digest("hex")}`;
const sums = { id: 5, name: "SHA256SUMS.txt", state: "uploaded", digest: DIGEST };

type Answer = { readonly assets: readonly object[] } | number;

/** A release that answers by the clock, which only the script's own waiting moves. */
function draftThat(answers: (ms: number) => Answer) {
  let clock = 0;
  const calls: string[] = [];
  const draft: Draft = {
    repository: "o/r",
    id: "42",
    token: "t",
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    request: (url, init) => {
      calls.push(`${init.method ?? "GET"} ${url.replace(/^https:\/\/[^/]+\/repos\/o\/r\/releases/, "")}`);
      if (init.method !== undefined) return Promise.resolve(new Response(init.method === "DELETE" ? null : "{}"));
      if (url.endsWith("/assets/5")) return Promise.resolve(new Response(SUMS));
      const now = answers(clock);
      return Promise.resolve(typeof now === "number" ? new Response("", { status: now }) : Response.json(now));
    },
  };
  return { draft, calls, waited: () => clock };
}

test("a draft and a file that GitHub shows late are waited for (#4513)", async () => {
  const late = draftThat((ms) => (ms < 60_000 ? 404 : ms < 90_000 ? { assets: [] } : { assets: [sums] }));
  expect(await download(late.draft, "SHA256SUMS.txt")).toEqual(SUMS);
  expect(late.waited()).toBe(90_000);
});

test("one that never comes fails and says what is missing, and a refusal is not waited for", async () => {
  const never = draftThat(() => 404);
  await expect(download(never.draft, "SHA256SUMS.txt")).rejects.toThrow(/release 42: gave up after 180 s; .*404/);
  const bare = draftThat(() => ({ assets: [{ ...sums, state: "starter" }] }));
  await expect(download(bare.draft, "SHA256SUMS.txt")).rejects.toThrow("the release does not list SHA256SUMS.txt");
  const other = draftThat(() => ({ assets: [{ ...sums, digest: "sha256:0" }] }));
  await expect(download(other.draft, "SHA256SUMS.txt")).rejects.toThrow("the release lists sha256:0");
  const refused = draftThat(() => 403);
  await expect(download(refused.draft, "SHA256SUMS.txt")).rejects.toThrow("answered 403");
  expect(refused.waited()).toBe(0);
});

test("the signature is attached to a draft that shows up late, in place of an earlier one", async () => {
  const signed = { id: 9, name: "SHA256SUMS.txt.sig", state: "uploaded", digest: null };
  const late = draftThat((ms) => (ms < 10_000 ? 404 : { assets: [sums, signed] }));
  await attach(late.draft, "SHA256SUMS.txt.sig", SUMS);
  expect(late.calls.slice(-3)).toEqual(["GET /42", "DELETE /assets/9", "POST /42/assets?name=SHA256SUMS.txt.sig"]);
});

test("the Sign job finds the draft by the id the Draft release job gives, never by its tag", () => {
  const { jobs } = Bun.YAML.parse(
    readFileSync(join(import.meta.dir, "..", "..", ".github", "workflows", "release.yml"), "utf8"),
  ) as {
    jobs: Record<
      string,
      { needs: string[]; outputs?: object; env?: Record<string, string>; steps: { id?: string; run?: string }[] }
    >;
  };
  const [draft, sign] = [jobs["release"], jobs["sign"]];
  expect(draft?.outputs).toEqual({ id: "${{ steps.draft.outputs.id }}" });
  expect(draft?.steps.find((step) => step.id === "draft")?.run).toContain("databaseId");
  expect(sign?.needs).toContain("release");
  expect(sign?.env?.["DRAFT"]).toBe("${{ needs.release.outputs.id }}");
  expect(sign?.steps.filter((step) => step.run?.includes("gh release"))).toEqual([]);
});
