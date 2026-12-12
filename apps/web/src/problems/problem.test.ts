import { describe, expect, test } from "bun:test";
import { causeOf, describeProblem, retryText } from "./problem.ts";

const NOW = Date.UTC(2026, 11, 4, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** hc's `why` for a mesh line, as a machine.list entry carries it (measured on hc 0.1.23). */
const MESH_VIA =
  "cannot reach exec '/home/u/.local/bin/doriface-host' connect --mesh --state-dir '/home/u/.local/state/doriface-host' 72fg6alfagah3mxb46qexqcaey";
const meshWhy = (line: string): string => `${MESH_VIA}: ${line}`;

/** Nothing a person reads in the primary line may be a path, a flag, a close code or a raw id. */
const LEAKS = [/\//, /--/, /\b4\d{3}\b/, /×/, /[0-9a-z]{26}/, /next try/];

const clean = (summary: string): void => {
  for (const leak of LEAKS) expect({ summary, leak: leak.test(summary) }).toEqual({ summary, leak: false });
};

describe("describeProblem: one calm line, the raw words kept as details", () => {
  test("an offline member says how long and when it is tried again, once, with the raw reason behind Details", () => {
    const why = meshWhy("laptop is offline (4404 ×156); next try in 270 s");
    const problem = describeProblem({ why, since: NOW - 12 * HOUR, nextTryAt: NOW + 4 * MINUTE, now: NOW });
    expect(problem.summary).toBe("Offline for 12h · Retrying in 4m");
    expect(problem.details).toContain(why);
    clean(problem.summary);
  });

  test("the timer inside the reason is used only when the status gives none, never both", () => {
    const problem = describeProblem({ why: meshWhy("laptop is offline (4404 ×3); next try in 270 s"), now: NOW });
    expect(problem.summary).toBe("Offline · Retrying in 4m");
    expect(problem.summary.match(/Retrying/g)).toHaveLength(1);
  });

  test("each refusal a mesh line or doriface-host connect gives reads as its own short cause", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["laptop refused this host's handshake; next try in 30 s", "Handshake refused · Retrying in 30s"],
      ["laptop is reconnecting; next try in 2 s", "Connection interrupted · Retrying in 2s"],
      ["laptop: the relay is rate limiting this host (4429); next try in 30 s", "Too many attempts · Retrying in 30s"],
      ["laptop: the mesh settles for 5 s after this host reconnected", "Reconnecting"],
      ["waiting for the dial budget", "Waiting to retry"],
      ["not a member of this mesh", "No longer in this mesh"],
      ["revoked from the mesh", "No longer in this mesh"],
      ["this host keeps no relay uplink, so it dials no member", "No relay connection"],
      ["doriface-host is not running", "Doriterm host not running"],
      ["closed with 4404", "Offline"],
      ["host h1 did not answer in time (4408)", "Not answering"],
      ["host h1 does not know this machine anymore: pair it again (4401)", "Needs pairing again"],
      ["the handshake with host h1 failed: its key may not match (4400)", "Identity changed"],
    ];
    for (const [line, summary] of cases) {
      const problem = describeProblem({ why: meshWhy(line), now: NOW });
      expect({ line, summary: problem.summary }).toEqual({ line, summary });
      clean(problem.summary);
    }
  });

  test("a reason no rule knows on a machine down since a known time still says how long it has been offline", () => {
    const problem = describeProblem({ why: "no route to host", since: NOW - 9 * 24 * HOUR, now: NOW });
    expect(problem.summary).toBe("Offline for 9d");
    expect(problem.details).toBe("Reason: no route to host");
  });

  test("a reason no rule knows reads as not reachable, and its words stay only in the details", () => {
    const problem = describeProblem({ why: "/opt/hc: weird failure 0xdeadbeef", now: NOW });
    expect(problem.summary).toBe("Not reachable");
    expect(problem.details).toContain("/opt/hc: weird failure 0xdeadbeef");
  });

  test("with no reason at all, an offline state says how long; nothing raw means no details", () => {
    expect(describeProblem({ why: null, since: NOW - 2 * HOUR, now: NOW })).toEqual({
      summary: "Offline for 2h",
      details: null,
      cause: "offline",
      needsPerson: false,
    });
  });

  test("a cause only a person can fix offers no retry timer", () => {
    const problem = describeProblem({ why: "not a member of this mesh", nextTryAt: NOW + MINUTE, now: NOW });
    expect(problem.summary).toBe("No longer in this mesh");
    expect(problem.needsPerson).toBe(true);
  });

  test("extra facts join the details under labels, in order, and empty ones are left out", () => {
    const problem = describeProblem({
      why: "closed with 4404",
      now: NOW,
      facts: [
        ["Fingerprint", "AB12 CD34"],
        ["Machine ID", "h-laptop"],
        ["Admitted by", null],
      ],
    });
    expect(problem.details).toBe("Reason: closed with 4404\nFingerprint: AB12 CD34\nMachine ID: h-laptop");
  });
});

test("causeOf reads the close code from every form hc and the host print it in", () => {
  expect(causeOf("(4404)")).toBe("offline");
  expect(causeOf("dial failed (4404 ×2)")).toBe("offline");
  expect(causeOf("closed with 4429")).toBe("rate-limited");
  expect(causeOf("")).toBe("unknown");
});

test("retryText says seconds under a minute, then the age's own unit, and now once it is due", () => {
  expect(retryText(NOW + 30_000, NOW)).toBe("Retrying in 30s");
  expect(retryText(NOW + 4 * MINUTE, NOW)).toBe("Retrying in 4m");
  expect(retryText(NOW + 3 * HOUR, NOW)).toBe("Retrying in 3h");
  expect(retryText(NOW - 1, NOW)).toBe("Retrying now");
});
