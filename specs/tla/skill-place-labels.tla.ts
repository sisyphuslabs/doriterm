// One session hides a lane, another shows it elsewhere: afterWrite in skills/doriterm/scripts/src/commit.ts and
// syncLabels in src/labels.ts. A look reads the document and the labels in either order; setLabel() writes only what that look found
// stale; recheck() looks again when the document moved. Left out: a person moving the tab in the app after both ended.
type Session = "hide" | "show";
type Place = "one" | "two" | "none";

let doc: Place = "one";
let version = 0;
let label: Place = "one";
let phase = { hide: "start", show: "start" };
let sawPlace = { hide: "one", show: "one" };
let sawVersion = { hide: 0, show: 0 };
let sawLabel = { hide: "one", show: "one" };
let read = { hide: "", show: "" };

export function write(id: Session) {
  if (phase[id] !== "start") return;
  if (id === "show" && doc !== "none") return;
  doc = id === "hide" ? "none" : "two";
  version++;
  phase[id] = "written";
}

export function look(id: Session, what: "doc" | "labels") {
  if (phase[id] !== "written" || read[id] === what) return;
  if (what === "doc") {
    sawPlace[id] = doc;
    sawVersion[id] = version;
  } else {
    sawLabel[id] = label;
  }
  if (read[id] === "") {
    read[id] = what;
    return;
  }
  read[id] = "";
  phase[id] = sawLabel[id] === sawPlace[id] ? "done" : "stale";
}

export function setLabel(id: Session) {
  if (phase[id] !== "stale") return;
  label = sawPlace[id] === "one" ? "one" : sawPlace[id] === "two" ? "two" : "none";
  phase[id] = "labelled";
}

export function recheck(id: Session) {
  if (phase[id] !== "labelled") return;
  phase[id] = version === sawVersion[id] ? "done" : "written";
}

export const labelsAreTrueAtRest = () =>
  phase.hide !== "done" || (phase.show !== "done" && phase.show !== "start") || label === doc;
