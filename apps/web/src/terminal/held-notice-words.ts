import { type MachineView, machineOf } from "@doriface/protocol";
import { meshLineHostId } from "../mesh/groups.ts";
import type { Hold, TypingState } from "./typing-state.ts";

const REASON: Record<Hold["why"], string> = {
  "not sent": " (the connection was away for more than 10 seconds)",
  "too much": " (too much was typed while the connection was away)",
  left: "",
  restarted: " (the program restarted)",
  "behind signal": "",
  unknown: "",
};

/** The notice's first line; `unknown` is what it says while nobody knows whether the input arrived. */
export function titleOf({ why, what }: Hold, unknown: string): string {
  if (why === "unknown") return unknown;
  if (why === "behind signal") return "Not sent: what you typed right after Ctrl+C or Ctrl+Z";
  return `Not sent: ${what === "paste" ? "your last paste" : "your last typing"}${REASON[why]}`;
}

/** What the person has to look at before they type on; null when nothing of theirs stands at the prompt. */
export function checkFirst(
  { why, longer }: Hold,
  { lineBegun, clearInDoubt }: Pick<TypingState, "lineBegun" | "clearInDoubt">,
  hint = "Check the terminal before you type on.",
): string | null {
  const away = why === "unknown" && longer ? "The connection was away for more than 10 seconds. " : "";
  if (clearInDoubt) return `${away}The old line may still be there. Check it before you type on.`;
  if (why === "unknown") return `${away}${hint}`;
  return lineBegun ? "The start of your line did arrive. Check it before you type on." : null;
}

/**
 * What the notice says while typed input may not have arrived (#5286): a machine added by hand, over ssh or with a
 * command, still runs what was typed once its line is back (#5322), while a mesh member and this page's own computer
 * keep the doubt. So does one added over ssh on a member that cuts its line off when it falls silent (`cutsOff`). A machine the list has not named yet is taken as added by hand, as Settings tells them apart
 * (`meshLineHostId`): until machine.list answers, the code cannot say it is a mesh member.
 */
export function unknownNotice(
  address: string,
  views: readonly MachineView[],
  cutsOff = false,
): { readonly title: string; readonly hint: string } {
  const machine = machineOf(address);
  const member =
    machine !== undefined && views.some((view) => view.name === machine && meshLineHostId(view) !== undefined);
  return machine !== undefined && !member && !cutsOff
    ? { title: "Typed input may still run later", hint: "Check the terminal before you type again." }
    : { title: "Typed input may not have arrived", hint: "Check the terminal before you type on." };
}
