// Two callers upload the same three chunks: artifact-upload.ts sends each one's in order, and artifactPut() in
// endpoint/artifact-put.ts handles one chunk at a time in the file both share. A reply may be lost, and the chunk is then
// sent again. "Held" counts whole chunks.
type Caller = "a" | "b";

let held = 0;
let stored = false;
let next = { a: 0, b: 0 };
let answered = { a: false, b: false };
let refused = false;

function take(caller: Caller) {
  if (stored) {
    answered[caller] = true;
    return;
  }
  if (next[caller] > held) {
    refused = true;
    return;
  }
  // A chunk already held is written again in place; nothing after it is dropped.
  if (next[caller] === held) held++;
  if (next[caller] === 2) stored = true;
}

export function put(caller: Caller) {
  if (answered[caller] || next[caller] > 2) return;
  take(caller);
  next[caller]++;
}
export function putAndLoseTheReply(caller: Caller) {
  if (answered[caller] || next[caller] > 2) return;
  take(caller);
}

export const noUploadIsRefused = () => !refused;
export const onlyAWholeArtifactIsStored = () => !stored || held === 3;
