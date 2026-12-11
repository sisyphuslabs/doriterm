import { describe, expect, test } from "bun:test";
import type { SkillUpdate } from "@doriface/protocol";
import type { StorageLike } from "../storage/guarded.ts";
import {
  mergeFailures,
  RECENT_MS,
  REMEMBER_MS,
  skillNotice,
  skillNotifier,
  type Toasts,
  unannounced,
} from "./skill-update-toast.ts";

const AT = "2026-12-04T00:00:00.000Z";
const NOW = Date.parse(AT) + 60_000;

const update = (over: Partial<SkillUpdate> = {}): SkillUpdate => ({
  id: `0.1.37@${AT}`,
  at: AT,
  version: "0.1.37",
  updated: [{ skill: "doriterm", dir: "~/.agents/skills" }],
  kept: [],
  ...over,
});

const leftAlone = (over: Partial<SkillUpdate> = {}): SkillUpdate =>
  update({ kept: [{ skill: "doriterm-ultimate", dir: "~/.agents/skills", kept: "unmanaged" }], ...over });

const memory = (): StorageLike => {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
};

const machines = (count: number, make: () => SkillUpdate, prefix = "m") =>
  Array.from({ length: count }, (_, index) => ({
    machine: `${prefix}${index}`,
    key: `${prefix}${index}`,
    update: make(),
  }));

describe("which updates are announced", () => {
  test("every machine updating every copy is silent: no notice at all", () => {
    expect(unannounced("core", machines(6, update), NOW, memory())).toEqual([]);
  });

  test("failures on several machines at once are one notice naming each machine", () => {
    const fresh = unannounced("core", [...machines(3, leftAlone), ...machines(5, update, "ok")], NOW, memory());

    expect(fresh.map((failure) => failure.machine)).toEqual(["m0", "m1", "m2"]);
    expect(skillNotice(fresh)).toEqual({
      type: "warning",
      title: "Agent skills not updated on 3 machines",
      description:
        "m0: SDK skill in ~/.agents/skills, not installed by Doriterm. " +
        "m1: SDK skill in ~/.agents/skills, not installed by Doriterm. " +
        "m2: SDK skill in ~/.agents/skills, not installed by Doriterm.",
    });
  });

  test("failures heard one after another merge into the notice already open", () => {
    const storage = memory();
    const first = unannounced("core", machines(1, leftAlone), NOW, storage);
    const later = unannounced("core", machines(3, leftAlone), NOW, storage);

    const merged = mergeFailures(first, later);
    expect(merged).toHaveLength(3);
    expect(mergeFailures(merged, first)).toEqual(merged);
    expect(skillNotice(merged).title).toBe("Agent skills not updated on 3 machines");
  });

  test("a copy left alone again by a later release is told once, not on every release", () => {
    const storage = memory();
    const one = [{ machine: null, key: "local", update: leftAlone() }];
    expect(unannounced("core", one, NOW, storage)).toHaveLength(1);
    expect(unannounced("core", one, NOW, storage)).toEqual([]);

    const next = [{ machine: null, key: "local", update: leftAlone({ id: "0.1.38@x", version: "0.1.38" }) }];
    expect(unannounced("core", next, NOW, storage)).toEqual([]);
    expect(unannounced("core", next, NOW + REMEMBER_MS, storage)).toEqual([]);
    expect(unannounced("other-core", one, NOW, storage)).toHaveLength(1);
  });

  test("a different copy left alone on a machine already told about is news", () => {
    const storage = memory();
    unannounced("core", [{ machine: null, key: "local", update: leftAlone() }], NOW, storage);
    const edited = leftAlone({ kept: [{ skill: "doriterm", dir: "~/.claude/skills", kept: "edited" }] });

    expect(unannounced("core", [{ machine: null, key: "local", update: edited }], NOW, storage)).toEqual([
      { machine: null, key: "local", left: [{ skill: "doriterm", dir: "~/.claude/skills", kept: "edited" }] },
    ]);
  });

  test("an update older than a week, or one with no readable time, is not news to a device that never saw it", () => {
    const entry = { machine: null, key: "local", update: leftAlone() };
    expect(unannounced("core", [entry], Date.parse(AT) + RECENT_MS + 1, memory())).toEqual([]);
    expect(unannounced("core", [{ ...entry, update: leftAlone({ at: "never" }) }], NOW, memory())).toEqual([]);
  });
});

const fakeToasts = () => {
  const added: { readonly title: string; readonly onRemove: () => void }[] = [];
  const updated: string[] = [];
  const toasts = {
    add: (options: Parameters<Toasts["add"]>[0]) => {
      added.push({ title: options.title, onRemove: options.onRemove });
      return `t${added.length}`;
    },
    update: (_id: string, options: Parameters<Toasts["update"]>[1]) => void updated.push(options.title),
  };
  return { added, updated, notify: skillNotifier(toasts, () => undefined) };
};

describe("how many notices show", () => {
  test("N machines updating at once raise no notice", () => {
    const { added, updated, notify } = fakeToasts();
    notify(unannounced("core", machines(5, update), NOW, memory()));
    expect([added.length, updated.length]).toEqual([0, 0]);
  });

  test("K failures heard at different times are exactly one notice, grown in place", () => {
    const { added, updated, notify } = fakeToasts();
    const storage = memory();
    notify(unannounced("core", machines(2, leftAlone), NOW, storage));
    notify(unannounced("core", machines(4, leftAlone), NOW, storage));
    notify(unannounced("core", machines(4, leftAlone), NOW, storage));

    expect(added.map((toast) => toast.title)).toEqual(["Agent skills not updated on 2 machines"]);
    expect(updated).toEqual(["Agent skills not updated on 4 machines"]);
  });

  test("after the person dismisses it, a new failure opens one new notice", () => {
    const { added, notify } = fakeToasts();
    const storage = memory();
    notify(unannounced("core", machines(1, leftAlone), NOW, storage));
    added[0]?.onRemove();
    notify(unannounced("core", machines(1, leftAlone, "n"), NOW, storage));

    expect(added).toHaveLength(2);
  });
});

describe("what the notice says", () => {
  test("one machine's failure names it and says why each copy was left", () => {
    expect(
      skillNotice([
        {
          machine: "build-1",
          key: "b1",
          left: [
            { skill: "doriterm", dir: "~/.claude/skills", kept: "edited" },
            { skill: "doriterm-ultimate", dir: "~/.agents/skills", kept: "unmanaged" },
          ],
        },
      ]),
    ).toEqual({
      type: "warning",
      title: "Agent skills not updated on build-1",
      description:
        "Agent skill in ~/.claude/skills, changed by you; SDK skill in ~/.agents/skills, not installed by Doriterm.",
    });
  });

  test("this computer's own host is named as this computer", () => {
    const left = [{ skill: "doriterm", dir: "~/.agents/skills", kept: "edited" as const }];
    expect(skillNotice([{ machine: null, key: "local", left }]).title).toBe(
      "Agent skills not updated on this computer",
    );
  });
});
