import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileJournal } from "../src/journal.ts";
import { workspaceApi } from "../src/workspace.ts";
import { fakeCore, shape, space, tab } from "./support/fake-core.ts";
import { scratchDir } from "./support/scratch.ts";

const NO_CONFIG = join(scratchDir(), "absent.json");

describe("two sessions that change the window at once", () => {
  test("undo takes the newest write back first, whichever session journaled first", async () => {
    const core = fakeCore({
      spaces: [space("sp-home", "Home", [tab("tb-a", "a", "t1")])],
      terminals: [{ address: "t1", name: "lane" }],
    });
    const journal = fileJournal(join(scratchDir(), "journal.json"));
    const wrote = Promise.withResolvers<void>();
    const mayRecord = Promise.withResolvers<void>();
    const slow = workspaceApi(
      {
        // Its own connection, as a separate session has.
        rpc: (method, params) => core.rpc(method, params),
        journal: {
          ...journal,
          record: async (...entry) => {
            wrote.resolve();
            await mayRecord.promise;
            return journal.record(...entry);
          },
        },
      },
      NO_CONFIG,
    );
    const fast = workspaceApi({ rpc: core.rpc, journal }, NO_CONFIG);

    const first = slow.renameTab("t1", "b");
    await wrote.promise;
    await fast.renameTab("t1", "c");
    mayRecord.resolve();
    await first;
    await fast.undo();
    const afterOne = shape(core.value());
    await fast.undo();

    expect(afterOne).toEqual({ Home: ["b"] });
    expect(shape(core.value())).toEqual({ Home: ["a"] });
  });
});

describe("where an entry goes", () => {
  const now = Date.UTC(2026, 10, 19);
  const clock = { now: () => new Date(now), sleep: () => Promise.resolve() };

  test.each([
    ["recorded before this write was sent (the document started over)", now + 1, ["old", "new"]],
    ["recorded after this write was sent", now, ["new", "old"]],
  ])("beside a higher version %s", async (_, sentAt, expected) => {
    const journal = fileJournal(join(scratchDir(), "journal.json"), clock);
    await journal.record("local", "old", [], { version: 40, sentAt: now });

    await journal.record("local", "new", [], { version: 2, sentAt });

    expect((await journal.stacks("local")).done.map((entry) => entry.label)).toEqual(expected);
  });
});
