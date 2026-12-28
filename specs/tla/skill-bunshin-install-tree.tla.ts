// endpoint-install.ts: one process installs the endpoint on two machines while the skill folder is updated under it.
// treeOf() reads the folder once; install() probes a machine for the tree's name and ship() sends the bytes. The update
// may land between any two of these steps.
type Version = 1 | 2;
type Machine = "a" | "b";

let folder: Version = 1;
let read: 0 | Version = 0;
let probed = { a: false, b: false };
let name = { a: 0, b: 0 };
let content = { a: 0, b: 0 };

export function skillUpdated() {
  folder = 2;
}

export function treeOf() {
  if (read === 0) read = folder;
}

export function probe(machine: Machine) {
  if (read !== 0) probed[machine] = true;
}

// The archive is made of the bytes the hash was made of, not of the folder as it is now.
export function ship(machine: Machine) {
  if (!probed[machine] || name[machine] !== 0) return;
  name[machine] = read;
  content[machine] = read;
}

export const aTreeHoldsWhatItsNameSays = () => name.a === content.a && name.b === content.b;
