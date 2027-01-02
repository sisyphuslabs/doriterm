// apps/web/src/workspace/use-layout-edits.ts, layoutOf().edit and the replay effect: one layout edit across one loss of the link.
// The link comes back as the same session over a new socket (contract v1.11: calls under way live on) or as a new
// connection (calls under way were rejected as the old one closed). Left out: a write the core took whose answer the old
// connection lost, which the document cannot tell from a refusal, and the REPLAY_TRIES limit.
type Call = "none" | "flying" | "taken" | "refused" | "failed";
let first: Call = "none";
let again: Call = "none";
let link = true;
let lost = false;
let interrupted = false;
let parked = false; // in afterReconnect
let applied = 0;

export const ask = () => {
  if (first !== "none") return;
  first = "flying";
  interrupted = !link;
};
// The session detaches or the connection closes: linkUp turns false, and an edit under way is marked.
export const drop = () => {
  if (lost) return;
  lost = true;
  link = false;
  if (first === "flying") interrupted = true;
};
export const take = () => {
  if (first !== "flying" || !link) return;
  first = "taken";
  applied++;
};
// A closing connection rejects the call at once; a call past its deadline is rejected whenever that comes.
export const refuse = () => {
  if (first !== "flying") return;
  if (interrupted) {
    first = "refused";
    parked = true;
  } else first = "failed";
};
export const resume = () => {
  link = true;
};
// A new connection: whatever the old one still had was rejected before this one opened.
export const reconnect = () => {
  if (first !== "flying") link = true;
};
// The effect, run on the link's return, on a document read and on a refusal.
export const replay = () => {
  if (!link || !parked) return;
  parked = false;
  again = "flying";
};
export const takeAgain = () => {
  if (again !== "flying" || !link) return;
  again = "taken";
  applied++;
};

export const appliedOnce = () => applied <= 1;
export const refusedIsKept = () => first !== "refused" || parked || again !== "none";
export const onlyALiveRefusalFails = () => first !== "failed" || !interrupted;
