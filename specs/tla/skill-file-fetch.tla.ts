// receive() in skills/doriterm/scripts/src/file-ref.ts: two fetches of one file into one path at once. Each writes two
// chunks to its part file, renames it into place, and removes what is left. A fetch may be killed at any step.
// Left out: the size and hash check, which judges the bytes received and not the file.
type Who = "a" | "b";
type Part = "absent" | "half" | "whole";

// One part file per fetch; with `shared`, both write "a"'s, as when its name was fixed.
const shared = false;
const partOf = (who: Who): Who => (shared ? "a" : who);

let part: Record<Who, Part> = { a: "absent", b: "absent" };
let file: "absent" | "half" | "whole" = "absent";
let step: Record<Who, "first" | "second" | "rename" | "done" | "failed" | "killed"> = { a: "first", b: "first" };

export function writeFirst(who: Who) {
  if (step[who] !== "first") return;
  part[partOf(who)] = "half";
  step[who] = "second";
}

export function writeSecond(who: Who) {
  if (step[who] !== "second") return;
  // The open file is written even after another fetch renamed it away.
  if (part[partOf(who)] === "half") part[partOf(who)] = "whole";
  step[who] = "rename";
}

export function rename(who: Who) {
  if (step[who] !== "rename") return;
  const mine = part[partOf(who)];
  if (mine === "absent") {
    step[who] = "failed";
    return;
  }
  file = mine;
  part[partOf(who)] = "absent";
  step[who] = "done";
}

export function kill(who: Who) {
  if (step[who] === "done" || step[who] === "failed") return;
  step[who] = "killed";
}

export const theFileIsWhole = () => file !== "half";
export const noFetchFails = () => step.a !== "failed" && step.b !== "failed";
