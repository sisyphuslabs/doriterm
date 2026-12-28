// agentsApi().stop() in skills/doriterm/scripts/src/agents.ts over root > a, b: a depth is ended together, and the next
// only once all of it settled. `a` was started with removeOnExit, so hc answers its kill with not_found.
// Left out: a sub-agent started after the tree was read.
type Kid = "a" | "b";
type Kill = "unasked" | "asked" | "ended" | "failed";

let live = { a: true, b: true, root: true };
let kill = { a: "unasked", b: "unasked", root: "unasked" };
let outcome: "running" | "resolved" | "thrown" = "running";
let orphaned = false;

const settled = (state: Kill) => state === "ended" || state === "failed";

export function leavesByItself(id: Kid) {
  live[id] = false;
}

export function endKids() {
  if (outcome !== "running" || kill.a !== "unasked") return;
  kill.a = "asked";
  kill.b = "asked";
}

export function kidAnswers(id: Kid, linkDown: boolean) {
  if (kill[id] !== "asked") return;
  if (linkDown) {
    kill[id] = "failed";
    return;
  }
  // not_found, from one that left first or `a` as it ends, counts as ended.
  live[id] = false;
  kill[id] = "ended";
}

export function nextDepth() {
  if (outcome !== "running" || kill.root !== "unasked") return;
  if (!settled(kill.a) || !settled(kill.b)) return;
  if (kill.a === "failed" || kill.b === "failed") {
    outcome = "thrown";
    return;
  }
  if (live.a || live.b) orphaned = true;
  kill.root = "asked";
}

export function rootAnswers() {
  if (kill.root !== "asked") return;
  live.root = false;
  kill.root = "ended";
  outcome = "resolved";
}

export const resolvedMeansAllEnded = () => outcome !== "resolved" || (!live.a && !live.b && !live.root);
export const noneIsLeftWithoutItsParent = () => !orphaned;
export const nothingIsStillEndingWhenItReturns = () =>
  outcome === "running" || (kill.a !== "asked" && kill.b !== "asked");
export const onlyADownLinkThrows = () => outcome !== "thrown" || kill.a === "failed" || kill.b === "failed";
