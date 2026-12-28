// machineFeed() in skills/doriterm/scripts/src/bunshin/fleet-events-machine.ts: two sources of one client read a machine's
// log of events a, b, c through one long poll. A source may leave and come back after where it stood. Left out: gaps,
// failed reads and their retry delay, and the page limit.
type Source = "one" | "two";

const EVENTS = "abc";
let head: 0 | 1 | 2 | 3 = 0;
let joined = { one: false, two: false };
let placed = { one: false, two: false };
let start = { one: 0, two: 0 };
let cursor = { one: 0, two: 0 };
let got = { one: "", two: "" };
let polling = false;
let asked = 0;

const putAt = (id: Source, at: number) => {
  placed[id] = true;
  start[id] = at;
  cursor[id] = at;
};

export function publish() {
  if (head === 0) head = 1;
  else if (head === 1) head = 2;
  else if (head === 2) head = 3;
}

// join(): a new source stands where the parked poll does; one further behind stops that poll.
export function join(id: Source) {
  if (joined[id]) return;
  joined[id] = true;
  if (!placed[id] && polling) putAt(id, asked);
  if (placed[id] && polling && cursor[id] < asked) polling = false;
}

export function leave(id: Source) {
  if (!joined[id]) return;
  joined[id] = false;
  if (!joined.one && !joined.two) polling = false;
}

// deliver() of a head read: sources without a place start at the head.
export function headArrives(id: Source) {
  if (polling || !joined[id] || placed[id]) return;
  putAt(id, head);
}

// run(): asks from the source furthest behind once every source has a place.
export function ask() {
  if (polling || (!joined.one && !joined.two)) return;
  if ((joined.one && !placed.one) || (joined.two && !placed.two)) return;
  if (joined.one && joined.two) asked = cursor.one < cursor.two ? cursor.one : cursor.two;
  else asked = joined.one ? cursor.one : cursor.two;
  polling = true;
}

const give = (id: Source) => {
  if (!joined[id]) return;
  const after = cursor[id] > asked ? cursor[id] : asked;
  got[id] += EVENTS.slice(after, head);
  if (cursor[id] < head) cursor[id] = head;
};

export function pageArrives() {
  if (!polling || head <= asked) return;
  polling = false;
  give("one");
  give("two");
}

export const eachEventOnceInOrder = () =>
  got.one === EVENTS.slice(start.one, cursor.one) && got.two === EVENTS.slice(start.two, cursor.two);
export const noPollWithoutASource = () => !polling || joined.one || joined.two;
