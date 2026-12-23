// HostSync.leave against joins, a second leave and a stop (apps/host/src/mesh/host-sync.ts, #4840). Mesh 1 is left first,
// mesh 2 joined next and perhaps left too, mesh 3 joined last. Left out: a third leave, and what sync does once it runs.
type Mesh = 0 | 1 | 2 | 3;
let file: Mesh = 1;
let running: Mesh = 1;
/** Each leave's `remove`, from the call until it settled: it takes out every mesh machine this core lists. */
let removing = { a: false, b: false };
/** HostSync's count of leaves not over yet. */
let leaves = 0;
let left = 0;
let stopped = false;
/** The mesh whose join session was handed over while leaving, 0 for none. */
let held: Mesh = 0;
let joined: Mesh = 1;
let attached: Mesh = 0;
let removedNew = false;
let startedAfterStop = false;

const sync = (session: Mesh) => {
  if (stopped) return;
  if (leaves > 0) {
    if (session !== 0) held = session;
    return;
  }
  if (file === 0) return;
  if (running === 0) {
    running = file;
    if (stopped) startedAfterStop = true;
  }
  if (session !== 0 && running === session) attached = session;
};

// MeshCommands.leave deletes mesh.json and calls HostSync.leave in one step.
export const leave = () => {
  if (file === 0 || left === 2 || stopped) return;
  left++;
  file = 0;
  leaves++;
  if (left === 1) removing.a = true;
  else removing.b = true;
};
export const join = () => {
  if (file !== 0 || joined === 3) return;
  joined = joined === 1 ? 2 : 3;
  file = joined;
  sync(joined);
};
// Reconciler removals land one by one while a `remove` runs.
export const removal = () => {
  if ((removing.a && running > 1) || (removing.b && running > 2)) removedNew = true;
};
// A leave's remove() settled, resolved or rejected, and the runtime stopped. A later leave waits for the one before it.
export const leaveEnds = (which: "a" | "b") => {
  if (!removing[which]) return;
  if (which === "b" && removing.a) return;
  removing[which] = false;
  running = 0;
  leaves--;
  if (leaves > 0) return;
  const session = held;
  held = 0;
  sync(session);
};
export const stop = () => {
  stopped = true;
};

/** Once every leave is over, a live host runs the mesh its file names and has that join's session on it. */
export const newMeshRuns = () =>
  stopped || leaves > 0 || file === 0 || file === 1 || (running === file && attached === file);
export const removalSparesTheNewMesh = () => !removedNew;
export const oneMeshAtATime = () => stopped || leaves > 0 || running === 0 || running === file;
export const nothingStartsAfterStop = () => !startedAfterStop;
