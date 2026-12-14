import { describe, expect, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import { laneLabels, normalizeProject, spaceForProject } from "../src/project.ts";

describe("project to space name", () => {
  test.each([
    ["acme", "acme-dori"],
    ["acme-dori", "acme-dori"],
    [" DORITERM-dori ", "doriterm-dori"],
    ["~", "home-dori"],
  ])("%p names the space %p", (given, name) => {
    expect(spaceForProject(given)).toBe(name);
  });

  test.each(["", "   ", "-dori", "with space", "a/b", "홈"])(
    "the unusable project %p is refused instead of defaulting to another project",
    (given) => {
      expect(() => normalizeProject(given)).toThrow(DoritermError);
    },
  );

  test("a lane's labels carry the suffixed space under both keys the window reads", () => {
    const labels = laneLabels("doriterm", "relay-fix");

    expect(labels).toMatchObject({
      workspace: "doriterm-dori",
      space: "doriterm-dori",
      lane: "relay-fix",
    });
  });

  test("a lane's task, attempt and task state ride as labels", () => {
    const labels = laneLabels("doriterm", "relay-fix", {
      task: "T-7",
      attempt: 2,
      state: "working",
    });

    expect(labels).toMatchObject({
      "dori.task": "T-7",
      "dori.attempt": "2",
      "dori.task-state": "working",
    });
  });

  test.each([{ state: "done" }, { status: "working" }])(
    "the lane task %p is usage, not a label",
    (given) => {
      expect(() => Reflect.apply(laneLabels, undefined, ["doriterm", "relay-fix", given])).toThrow(
        DoritermError,
      );
    },
  );
});
