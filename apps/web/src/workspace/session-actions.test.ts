import { describe, expect, test } from "bun:test";
import { HcRpcError } from "@doriface/protocol";
import type { LayoutTab } from "./layout-model.ts";
import {
  afterEnd,
  EndFailed,
  endFailureNotice,
  endSession,
  renameSession,
  renameTerminalAndTab,
  type SessionCalls,
} from "./session-actions.ts";

type Call = { readonly method: string; readonly params: unknown };

/** The calls a session action makes, recorded; terminal.kill answers with a finished terminal. */
function recorder() {
  const calls: Call[] = [];
  const record =
    (method: string) =>
    (params: unknown): Promise<{ readonly state: "finished" }> => {
      calls.push({ method, params });
      return Promise.resolve({ state: "finished" });
    };
  const connection: SessionCalls = {
    label: record("terminal.label"),
    kill: record("terminal.kill"),
    rm: record("terminal.rm"),
  };
  return { calls, connection };
}

/** Calls whose `method` is refused with an hc error of this kind; the kill otherwise reports the program finished. */
function refusing(method: "kill" | "rm", kind: string): SessionCalls {
  const refuse = (): Promise<never> =>
    Promise.reject(new HcRpcError({ code: -32000, message: `${method}: ${kind}`, data: { kind } }));
  return {
    label: () => Promise.resolve({}),
    kill: method === "kill" ? refuse : () => Promise.resolve({ state: "finished" }),
    rm: method === "rm" ? refuse : () => Promise.resolve({}),
  };
}

/** A layout tab over these terminals, in a document unless `transient`. */
const tab = (key: string, addresses: readonly string[], transient = false): LayoutTab => ({
  key,
  id: key,
  space: "s",
  spaceKey: "s",
  machine: null,
  name: "",
  root: { kind: "leaf" } as never,
  pinned: false,
  panes: addresses.map((address, index) => ({ id: `p${index}`, address, mod: null, props: null })),
  readOnly: null,
  transient,
});

/** A call refused with an hc error of this kind. */
const refusedWith = (kind: string) => (): Promise<never> =>
  Promise.reject(new HcRpcError({ code: -32000, message: kind, data: { kind } }));

/** What an End that must fail rejects with. */
async function rejection(run: Promise<void>): Promise<unknown> {
  try {
    await run;
  } catch (cause) {
    return cause;
  }
  throw new Error("the End resolved, but it was expected to fail");
}

describe("session actions", () => {
  test("a rename is the herdr.name label, and an empty name removes it (herdr-app label rules)", async () => {
    const { calls, connection } = recorder();
    await renameSession(connection, "t3", "  deploy  ");
    await renameSession(connection, "t3", "");
    expect(calls).toEqual([
      { method: "terminal.label", params: { terminal: "t3", labels: { "herdr.name": "deploy" } } },
      { method: "terminal.label", params: { terminal: "t3", labels: { "herdr.name": "" } } },
    ]);
  });

  test("a session's rename also names the tab that shows only it, never a split tab or one in no document", async () => {
    const renamed: string[] = [];
    const layout = {
      tabs: [tab("solo", ["t1"]), tab("split", ["t2", "t3"]), tab("fresh", ["t4"], true)],
      renameTab: (key: string, name: string) => {
        renamed.push(`${key}=${name}`);
        return Promise.resolve();
      },
    };
    const { calls, connection } = recorder();
    await Promise.all(
      ["t1", "t2", "t4"].map((address) => renameTerminalAndTab(connection, layout, address, " deploy ")),
    );
    expect(calls.map((call) => call.params)).toEqual(
      ["t1", "t2", "t4"].map((terminal) => ({ terminal, labels: { "herdr.name": "deploy" } })),
    );
    expect(renamed).toEqual(["solo=deploy"]);
  });

  test("ending marks the terminal for removal with the kill, then removes the finished terminal", async () => {
    const { calls, connection } = recorder();
    await endSession(connection, "box/t2");
    expect(calls).toEqual([
      { method: "terminal.label", params: { terminal: "box/t2", labels: { "herdr.end": "1" } } },
      { method: "terminal.kill", params: { terminal: "box/t2" } },
      { method: "terminal.rm", params: { terminal: "box/t2" } },
    ]);
  });

  test("the removal goes out with the kill, before its answer: one round trip through a host that holds it (#1271)", async () => {
    const killed = Promise.withResolvers<{ readonly state: "finished" }>();
    const { calls, connection } = recorder();
    const run = endSession({ ...connection, kill: () => killed.promise }, "t6");
    expect(calls.map((call) => call.method)).toEqual(["terminal.label", "terminal.rm"]);
    killed.resolve({ state: "finished" });
    await run;
    expect(calls).toHaveLength(2);
  });

  test("a host that does not hold the removal refuses it as live: it is sent again after the kill (#1271)", async () => {
    let live = true;
    let removals = 0;
    await endSession(
      {
        label: () => Promise.resolve({}),
        kill: async () => {
          await Promise.resolve();
          live = false;
          return { state: "finished" };
        },
        rm: () => {
          removals += 1;
          return live ? refusedWith("live")() : Promise.resolve({});
        },
      },
      "t7",
    );
    expect(removals).toBe(2);
  });

  test("a screen that leaves when the program exits waits for End's terminal.rm", async () => {
    const asked = Promise.withResolvers<void>();
    const removed = Promise.withResolvers<unknown>();
    const connection: SessionCalls = {
      label: () => Promise.resolve({}),
      kill: () => Promise.resolve({ state: "finished" }),
      rm: () => {
        asked.resolve();
        return removed.promise;
      },
    };
    const left: string[] = [];
    const ending = endSession(connection, "t4");
    afterEnd("t4", () => left.push("t4"));
    afterEnd("t5", () => left.push("t5"));
    await asked.promise;
    // The program has exited and terminal.rm is out, unanswered: only the session with no End in flight has left.
    expect(left).toEqual(["t5"]);
    removed.resolve({});
    await ending;
    expect(left).toEqual(["t5", "t4"]);
  });

  test("an End whose kill is refused takes its mark back; one whose removal fails after the kill keeps it", async () => {
    const calls: { readonly method: string; readonly params: unknown }[] = [];
    const failing = (fails: "kill" | "rm"): SessionCalls => {
      const answer =
        (method: "label" | "kill" | "rm") =>
        (params: unknown): Promise<{ readonly state: "finished" }> => {
          calls.push({ method, params });
          return method === fails
            ? Promise.reject(new HcRpcError({ code: -32000, message: `${method}: busy`, data: { kind: "busy" } }))
            : Promise.resolve({ state: "finished" });
        };
      return { label: answer("label"), kill: answer("kill"), rm: answer("rm") };
    };
    await expect(endSession(failing("kill"), "t10")).rejects.toThrow("kill: busy");
    expect(calls.filter((call) => call.method === "label").map((call) => call.params)).toEqual([
      { terminal: "t10", labels: { "herdr.end": "1" } },
      { terminal: "t10", labels: { "herdr.end": "" } },
    ]);
    calls.length = 0;
    // The program was killed: the host still removes it, so the mark stays.
    await expect(endSession(failing("rm"), "t11")).rejects.toThrow("rm: busy");
    expect(calls.filter((call) => call.method === "label")).toHaveLength(1);
  });

  test("a terminal already gone when End's kill or rm lands counts as ended; any other refusal does not", async () => {
    await endSession(refusing("rm", "not_found"), "t8");
    await endSession(refusing("kill", "not_found"), "t8");
    await expect(endSession(refusing("rm", "busy"), "t9")).rejects.toThrow("rm: busy");
  });

  test("an earlier End of the same session settling does not release a screen waiting on a later one", async () => {
    const first = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    const removals = [first, second];
    const connection: SessionCalls = {
      label: () => Promise.resolve({}),
      kill: () => Promise.resolve({ state: "finished" }),
      rm: () => removals.shift()?.promise ?? Promise.resolve({}),
    };
    const left: string[] = [];
    const earlier = endSession(connection, "t7");
    const later = endSession(connection, "t7");
    first.resolve({});
    await earlier;
    afterEnd("t7", () => left.push("t7"));
    expect(left).toEqual([]);
    second.resolve({});
    await later;
    expect(left).toEqual(["t7"]);
  });

  test("a failed End lets the screen leave, and the next exit of that session leaves at once", async () => {
    const connection: SessionCalls = {
      label: () => Promise.resolve({}),
      kill: () => Promise.reject(new Error("no such terminal")),
      rm: () => Promise.resolve({}),
    };
    const left: string[] = [];
    const ending = endSession(connection, "t6");
    afterEnd("t6", () => left.push("after-failure"));
    await expect(ending).rejects.toThrow("no such terminal");
    afterEnd("t6", () => left.push("later"));
    expect(left).toEqual(["after-failure", "later"]);
  });

  test("an End that rejects after its kill went through says so; one whose kill was refused does not (#1342)", async () => {
    const cleanup = await rejection(endSession(refusing("rm", "busy"), "k/t1"));
    expect(cleanup).toMatchObject({ message: "rm: busy", address: "k/t1", killed: true });
    const refused = await rejection(endSession(refusing("kill", "busy"), "k/t2"));
    expect(refused).toMatchObject({ message: "kill: busy", address: "k/t2", killed: false });
  });

  test("a kill that finds the session already gone counts as ended when End then rejects (#1342)", async () => {
    const calls: SessionCalls = {
      label: refusedWith("busy"),
      kill: refusedWith("not_found"),
      rm: () => Promise.resolve({}),
    };
    expect(await rejection(endSession(calls, "k/t3"))).toMatchObject({ message: "busy", killed: true });
  });

  test("a second End of a session, started while the first is in flight, keeps each End's own outcome (#1855)", async () => {
    // The first End's kill goes through and its terminal.rm is held open; the second End starts exactly then and its
    // kill is refused. The first End then fails its removal: it still ended the program, whatever the second did.
    const rmCalled = Promise.withResolvers<void>();
    const rmAnswer = Promise.withResolvers<never>();
    let kills = 0;
    const calls: SessionCalls = {
      label: () => Promise.resolve({}),
      kill: () => (++kills === 1 ? Promise.resolve({ state: "finished" }) : refusedWith("busy")()),
      rm: () => {
        rmCalled.resolve();
        return rmAnswer.promise;
      },
    };
    const first = rejection(endSession(calls, "k/t4"));
    await rmCalled.promise;
    const second = await rejection(endSession(calls, "k/t4"));
    expect(second).toMatchObject({ message: "busy", killed: false });
    rmAnswer.reject(new HcRpcError({ code: -32000, message: "rm: busy", data: { kind: "busy" } }));
    expect(await first).toMatchObject({ message: "rm: busy", killed: true });
  });

  test("the same session closed twice at the same moment: each End reports its own outcome (#1855)", async () => {
    let kills = 0;
    const calls: SessionCalls = {
      label: () => Promise.resolve({}),
      kill: () => (++kills === 1 ? Promise.resolve({ state: "finished" }) : refusedWith("busy")()),
      rm: refusedWith("permission"),
    };
    const [first, second] = await Promise.all([
      rejection(endSession(calls, "k/t5")),
      rejection(endSession(calls, "k/t5")),
    ]);
    expect(first).toMatchObject({ message: "permission", killed: true });
    expect(second).toMatchObject({ message: "busy", killed: false });
  });

  test("several sessions failing for different reasons: the notice names each, with its own cause (#1838)", async () => {
    const byAddress: Record<string, SessionCalls> = {
      // The kill is refused: the program keeps running.
      "m/a": { label: () => Promise.resolve({}), kill: refusedWith("kill refused"), rm: () => Promise.resolve({}) },
      // The kill went through, the removal was refused: ended, not cleaned up.
      "m/b": refusing("rm", "permission denied"),
      // End's mark was refused and the terminal was already gone: ended.
      "m/c": { label: refusedWith("label timed out"), kill: refusedWith("not_found"), rm: () => Promise.resolve({}) },
      // The kill is refused for another reason: also keeps running.
      "m/d": { label: () => Promise.resolve({}), kill: refusedWith("host busy"), rm: () => Promise.resolve({}) },
    };
    const names: Record<string, string> = { "m/a": "build", "m/b": "server", "m/c": "logs", "m/d": "shell" };
    const failures = await Promise.all(
      Object.entries(byAddress).map(async ([address, calls]) => ({
        name: names[address] ?? address,
        cause: await rejection(endSession(calls, address)),
      })),
    );
    expect(failures.map((failure) => failure.cause instanceof EndFailed && failure.cause.killed)).toEqual([
      false,
      true,
      true,
      false,
    ]);
    const notice = endFailureNotice(failures);
    expect(notice.title).toBe("2 sessions did not end");
    expect(notice.description).toBe(
      [
        "build did not end: kill refused.",
        "shell did not end: host busy.",
        "server ended, but removing it failed: rm: permission denied.",
        "logs ended, but removing it failed: label timed out.",
        "Those that did not end keep running outside any tab, and open as tabs again within a few seconds.",
      ].join(" "),
    );
  });

  test("a notice for sessions that all ended says none keeps running (#1838)", async () => {
    const one = endFailureNotice([
      { name: "server", cause: await rejection(endSession(refusing("rm", "busy"), "n/a")) },
    ]);
    expect(one).toEqual({
      title: "server ended, but was not removed",
      description: "server ended, but removing it failed: rm: busy.",
    });
    const kept = endFailureNotice([
      { name: "build", cause: await rejection(endSession(refusing("kill", "busy"), "n/b")) },
    ]);
    expect(kept).toEqual({
      title: "build did not end",
      description:
        "build did not end: kill: busy. It keeps running outside any tab, and opens as a tab again within a few seconds.",
    });
  });
});
