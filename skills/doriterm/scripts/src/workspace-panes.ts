// dt.workspace's pane calls. A pane is the terminal it shows (`t3`, `build/t3` on that machine's
// window) or its pane id; a tab id or name stands for a tab's only pane, and for the whole tab in
// equalize and setAxis. split and hidePane are dt.panes' own planner, for a terminal pane.
import type { Change, Plan, Snapshot } from "./commit.ts";
import { checkChoice } from "./dialect/refusals.ts";
import { fail } from "./errors.ts";
import { AXES, type Axis } from "./pane-tree.ts";
import { planClose, planOpen } from "./pane-plan.ts";
import { planEqualize, planMovePane, planResize, planSwap, planTurn, type Side } from "./panes.ts";
import { localOf, wordsOf, type Target } from "./targets.ts";
import { checked, PANE } from "./workspace-options.ts";
import type { At } from "./workspace.ts";

type OnTargets = (
  given: At,
  names: readonly string[],
  label: string,
) => Promise<{
  readonly at: { readonly machine: string };
  readonly run: (
    plan: (snap: Snapshot, targets: readonly Target[]) => Plan,
    asked?: string,
  ) => Promise<Change>;
}>;

type Asked = { readonly asked?: string };

const named = (snap: Snapshot, targets: readonly Target[], given: readonly string[]) =>
  given.map((name, index) => {
    const target = targets[index];
    return target === undefined ? name : localOf(snap, target);
  });

export const paneCalls = (onTargets: OnTargets) => {
  const act = async (
    call: string,
    extra: readonly string[],
    given: At & Asked,
    names: readonly string[],
    label: string,
    plan: (
      snap: Snapshot,
      local: readonly string[],
      asked: string | undefined,
      machine: string,
    ) => Plan,
  ): Promise<Change> => {
    const at = checked(call, given, [...PANE, ...extra]);
    const asked = wordsOf(at.asked);
    const pending = await onTargets(at, names, label);
    const { machine } = pending.at;
    return pending.run(
      (snap, targets) => plan(snap, named(snap, targets, names), asked, machine),
      asked,
    );
  };
  return {
    split: (pane: string, terminal: string, given: At & Asked & { readonly side?: Side } = {}) =>
      act(
        "split",
        ["side"],
        given,
        [pane, terminal],
        `split ${pane} with ${terminal}`,
        (snap, [at = pane, shown = terminal], asked, machine) =>
          planOpen(
            machine,
            { kind: "terminal", terminal: shown },
            {
              beside: at,
              ...(given.side === undefined ? {} : { side: given.side }),
              ...(asked === undefined ? {} : { asked }),
            },
            { pane: "" },
            "refuse",
          )(snap),
      ),
    movePane: (pane: string, beside: string, given: At & Asked & { readonly side?: Side } = {}) =>
      act(
        "movePane",
        ["side"],
        given,
        [pane, beside],
        `move pane ${pane} beside ${beside}`,
        (snap, [from = pane, to = beside], asked) =>
          planMovePane(snap, from, to, { side: given.side, asked }),
      ),
    swapPanes: (a: string, b: string, given: At & Asked = {}) =>
      act(
        "swapPanes",
        [],
        given,
        [a, b],
        `swap panes ${a} and ${b}`,
        (snap, [one = a, two = b], asked) => planSwap(snap, one, two, asked),
      ),
    resizePane: async (
      pane: string,
      share: number,
      given: At & Asked & { readonly axis?: Axis } = {},
    ) => {
      if (given.axis !== undefined) checkChoice(fail, "resizePane", "axis", given.axis, AXES);
      return act(
        "resizePane",
        ["axis"],
        given,
        [pane],
        `resize pane ${pane} to ${share}`,
        (snap, [at = pane], asked) => planResize(snap, at, share, { axis: given.axis, asked }),
      );
    },
    equalize: (tab: string, given: At & Asked = {}) =>
      act("equalize", [], given, [tab], `equalize ${tab}`, (snap, [at = tab], asked) =>
        planEqualize(snap, at, asked),
      ),
    setAxis: async (target: string, axis: Axis, given: At & Asked = {}) => {
      checkChoice(fail, "setAxis", "axis", axis, AXES);
      return act(
        "setAxis",
        [],
        given,
        [target],
        `lay ${target} out as a ${axis}`,
        (snap, [at = target], asked) => planTurn(snap, at, axis, asked),
      );
    },
    hidePane: (pane: string, given: At & Asked = {}) =>
      act("hidePane", [], given, [pane], `hide pane ${pane}`, (snap, [at = pane], asked) =>
        planClose(at, asked)(snap),
      ),
  };
};
