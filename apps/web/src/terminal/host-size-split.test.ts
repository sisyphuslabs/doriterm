import { expect, test } from "bun:test";
import type { GridSize } from "./given-sizes.ts";
import { fitGrid, HostSize, type SizedStream, type ViewGrid } from "./host-size.ts";

/** Simulates wterm's grid + synchronous onResize callback into HostSize. */
function wiredGrid(
  box: GridSize,
  onResize: (cols: number, rows: number) => void,
): ViewGrid & { readonly resizes: string[] } {
  const resizes: string[] = [];
  const view = {
    resizes,
    autoResize: true,
    cols: 80,
    rows: 24,
    resize(cols: number, rows: number) {
      view.cols = cols;
      view.rows = rows;
      resizes.push(`${cols}x${rows}`);
      onResize(cols, rows);
    },
    fit() {
      if (view.cols !== box.cols || view.rows !== box.rows) view.resize(box.cols, box.rows);
    },
  };
  return view;
}

/** Minimal herdr-core viewer size arbiter matching viewers.rs apply_size/touch. */
function core() {
  const viewers = new Map<string, { size: GridSize | null; activeAt: number }>();
  const frames: string[] = [];
  let pty: GridSize | null = null;
  let clock = 0;
  const apply = (): void => {
    let leader: { size: GridSize | null; activeAt: number } | undefined;
    for (const each of viewers.values()) if (leader === undefined || each.activeAt >= leader.activeAt) leader = each;
    pty = leader?.size ?? pty;
  };
  const touch = (id: string, size?: GridSize): void => {
    const each = viewers.get(id) ?? { size: null, activeAt: -1 };
    viewers.set(id, { size: size ?? each.size, activeAt: (clock += 1) });
    apply();
  };
  const viewer = (id: string): SizedStream => ({
    resize: (cols, rows) => {
      frames.push(`${id} resize ${cols}x${rows}`);
      touch(id, { cols, rows });
      return true;
    },
    focus: (gained) => {
      frames.push(`${id} focus ${gained}`);
      if (gained) touch(id);
      return true;
    },
  });
  const attach = (id: string, size: GridSize, resumed: boolean): { stream: SizedStream; size: GridSize } => {
    viewers.set(id, { size, activeAt: resumed ? -1 : (clock += 1) });
    apply();
    return { stream: viewer(id), size: pty ?? size };
  };
  const detach = (id: string): void => {
    viewers.delete(id);
    apply();
  };
  return { viewer, attach, detach, frames, pty: () => pty };
}

const framesOf = (host: ReturnType<typeof core>, id: string): string[] =>
  host.frames.filter((frame) => frame.startsWith(`${id} `));

test("a desktop background pane whose pty is led by a wider viewer draws at the pty's grid, then restores its own box on focus (#3594, #2390)", () => {
  const host = core();
  const leader = host.viewer("leader");
  const leaderSize = new HostSize(false);
  leaderSize.resize(leader, 120, 40);
  leaderSize.focus(leader, true);

  const pane = new HostSize(false);
  let stream: SizedStream | null = null;
  const box = { cols: 72, rows: 40 };
  const view = wiredGrid(box, (cols, rows) => pane.resize(stream, cols, rows));
  const asked = pane.asks(view);
  const answer = host.attach("pane", asked, true);
  // Layout settles wider while the reattach is in flight (stream.current is still null until answered, #2390).
  Object.assign(box, { cols: 74 });
  fitGrid(view);
  stream = answer.stream;
  pane.attached(stream, view, { asked, size: answer.size, reattach: "background" });

  // Draws at the leader's 120x40 grid (so full-width TUI footers never wrap into ghosts) without stealing the pty.
  expect(view.autoResize).toBe(false);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 120, rows: 40 });
  expect(host.pty()).toEqual({ cols: 120, rows: 40 });
  expect(framesOf(host, "pane")).toEqual([]);

  // Leader resizes: background pane follows so view.cols always matches pty.cols.
  leaderSize.resize(leader, 105, 40);
  pane.ptySized(stream, view, { cols: 105, rows: 40 });
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 105, rows: 40 });
  expect(framesOf(host, "pane")).toEqual([]);

  // Focusing this pane restores autoResize, fits back to its own box (74x40), and sends resize before focus (#2390).
  pane.focus(stream, true);
  expect(view.autoResize).toBe(true);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 74, rows: 40 });
  expect(framesOf(host, "pane")).toEqual(["pane resize 74x40", "pane focus true"]);
  expect(host.pty()).toEqual({ cols: 74, rows: 40 });
});

test("a desktop background pane following another viewer restores its own box and sends held size when that viewer leaves (#3594, #2390)", () => {
  const host = core();
  const leader = host.viewer("leader");
  new HostSize(false).resize(leader, 120, 40);

  const pane = new HostSize(false);
  let stream: SizedStream | null = null;
  const box = { cols: 72, rows: 40 };
  const view = wiredGrid(box, (cols, rows) => pane.resize(stream, cols, rows));
  const asked = pane.asks(view);
  const answer = host.attach("pane", asked, true);
  Object.assign(box, { cols: 74 });
  fitGrid(view);
  stream = answer.stream;
  pane.attached(stream, view, { asked, size: answer.size, reattach: "background" });
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 120, rows: 40 });

  host.detach("leader");
  expect(host.pty()).toEqual({ cols: 72, rows: 40 });
  pane.ptySized(stream, view, { cols: 72, rows: 40 });
  expect(view.autoResize).toBe(true);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 74, rows: 40 });
  expect(framesOf(host, "pane")).toEqual(["pane resize 74x40"]);
  expect(host.pty()).toEqual({ cols: 74, rows: 40 });
});

test("an unfocused desktop split pane follows a wider viewer that takes over the pty, then reclaims its own box on focus (#3594)", () => {
  const host = core();
  const pane = new HostSize(false);
  let stream: SizedStream | null = null;
  const box = { cols: 72, rows: 40 };
  const view = wiredGrid(box, (cols, rows) => pane.resize(stream, cols, rows));
  const asked = pane.asks(view);
  const answer = host.attach("pane", asked, false);
  stream = answer.stream;
  pane.attached(stream, view, { asked, size: answer.size, reattach: null });
  pane.focus(stream, true);
  // User clicks a sibling split pane, blurring this pane.
  pane.focus(stream, false);
  expect(framesOf(host, "pane")).toEqual(["pane focus true", "pane focus false"]);

  // Another desktop window takes over the pty at 120x40.
  const other = host.attach("other", { cols: 120, rows: 40 }, false);
  expect(host.pty()).toEqual({ cols: 120, rows: 40 });
  pane.ptySized(stream, view, other.size);
  expect(view.autoResize).toBe(false);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 120, rows: 40 });
  expect(framesOf(host, "pane")).toEqual(["pane focus true", "pane focus false"]);

  // User clicks back into this split pane: it fits its own box and reclaims the pty.
  pane.focus(stream, true);
  expect(view.autoResize).toBe(true);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 72, rows: 40 });
  expect(host.pty()).toEqual({ cols: 72, rows: 40 });
});

test("a divider/sidebar hold release sends the settled size even when it matches a pre-reattach size (#3594, #3587)", () => {
  const host = core();
  const pane = new HostSize(false);
  const first = host.attach("pane", { cols: 80, rows: 40 }, false);
  const box = { cols: 80, rows: 40 };
  const view = wiredGrid(box, () => undefined);
  pane.asks(view);
  pane.attached(first.stream, view, { asked: { cols: 80, rows: 40 }, size: { cols: 80, rows: 40 }, reattach: null });
  // Previous resize recorded #sent = 60x40.
  pane.resize(first.stream, 60, 40);
  expect(host.pty()).toEqual({ cols: 60, rows: 40 });

  // Pane reattaches at 90x40 (e.g. after reconnect or wider layout).
  Object.assign(box, { cols: 90 });
  const asked = pane.asks(view);
  const second = host.attach("pane", asked, true);
  pane.attached(second.stream, view, { asked, size: second.size, reattach: "in use" });
  expect(host.pty()).toEqual({ cols: 90, rows: 40 });

  // Divider drag / sidebar slide holds the grid and settles at 60x40: must still send 60x40!
  pane.hold("move");
  pane.resize(second.stream, 60, 40);
  pane.release(second.stream, "move");
  expect(host.pty()).toEqual({ cols: 60, rows: 40 });
});

/** A desktop pane attached at its 80x24 box, not focused, with a drag holding its size. */
function heldPane() {
  const host = core();
  const pane = new HostSize(false);
  let stream: SizedStream | null = null;
  const box = { cols: 80, rows: 24 };
  const view = wiredGrid(box, (cols, rows) => pane.resize(stream, cols, rows));
  const asked = pane.asks(view);
  const answer = host.attach("pane", asked, false);
  stream = answer.stream;
  pane.attached(stream, view, { asked, size: answer.size, reattach: null });
  pane.hold("move");
  // The grid follows the drag to a 90x24 box; the host hears nothing until the release.
  Object.assign(box, { cols: 90 });
  view.fit();
  return { host, pane, view, stream };
}

test("a drag's held size is dropped when another viewer takes the pty mid-drag: nothing at release, the box's fit at focus (#3753 review)", () => {
  const { host, pane, view, stream } = heldPane();
  const other = host.attach("other", { cols: 120, rows: 30 }, false);
  pane.ptySized(stream, view, other.size);
  pane.release(stream, "move");
  expect(pane.followingPty).toBe(true);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 120, rows: 30 });
  expect(framesOf(host, "pane")).toEqual([]);
  expect(host.pty()).toEqual({ cols: 120, rows: 30 });

  pane.focus(stream, true);
  expect(framesOf(host, "pane")).toEqual(["pane resize 90x24", "pane focus true"]);
  expect(host.pty()).toEqual({ cols: 90, rows: 24 });
});

test("a drag no other viewer interrupts sends the size it settled on once at release (#3753 review)", () => {
  const { host, pane, stream } = heldPane();
  pane.release(stream, "move");
  expect(framesOf(host, "pane")).toEqual(["pane resize 90x24"]);
  expect(host.pty()).toEqual({ cols: 90, rows: 24 });
});

test("a headless size event while disconnected (stream === null) never locks an unfocused pane to 200x120 (#2390, #3594)", () => {
  const pane = new HostSize(false);
  const box = { cols: 72, rows: 40 };
  const view = wiredGrid(box, () => undefined);
  pane.asks(view);
  pane.ptySized(null, view, { cols: 200, rows: 120 });
  expect(view.autoResize).toBe(true);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 72, rows: 40 });
});

test("a watching touch view keeps following the PC PTY on bare focus and notifies following listeners before fit() on inputStarts (#3406)", () => {
  const host = core();
  const pc = host.viewer("pc");
  new HostSize(false).resize(pc, 120, 40);

  const phone = new HostSize(true);
  let stream: SizedStream | null = null;
  const box = { cols: 33, rows: 30 };
  const events: string[] = [];
  phone.onFollowingPty((following) => events.push(`following:${following}`));
  const view = wiredGrid(box, (cols, rows) => {
    events.push(`resize:${cols}x${rows}`);
    phone.resize(stream, cols, rows);
  });

  const asked = phone.asks(view);
  const answer = host.attach("phone", asked, true);
  stream = answer.stream;
  phone.attached(stream, view, { asked, size: answer.size, reattach: null });

  expect(phone.followingPty).toBe(true);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 120, rows: 40 });
  expect(framesOf(host, "phone")).toEqual([]);

  // Rotating / resizing while watching + bare focus must NOT exit followingPty or steal the PC's PTY (D1).
  Object.assign(box, { cols: 65, rows: 29 });
  phone.focus(stream, true);
  expect(phone.followingPty).toBe(true);
  expect(view.autoResize).toBe(false);
  expect({ cols: view.cols, rows: view.rows }).toEqual({ cols: 120, rows: 40 });
  expect(host.pty()).toEqual({ cols: 120, rows: 40 });
  expect(framesOf(host, "phone")).toEqual([]);

  // Starting input clears followingPty BEFORE fitOwnBox() runs so scale is cleared ahead of measurement.
  events.length = 0;
  phone.inputStarts(stream, view);
  expect(phone.followingPty).toBe(false);
  expect(events[0]).toBe("following:false");
  expect(events[1]).toBe("resize:65x29");
  expect(host.pty()).toEqual({ cols: 65, rows: 29 });
});

test("a reconnect repaint temporarily uses the old grid without sending either resize to the pty", () => {
  const host = core();
  const stream = host.viewer("pane");
  const pane = new HostSize(false);
  const view = wiredGrid({ cols: 100, rows: 42 }, (cols, rows) => pane.resize(stream, cols, rows));
  view.fit();
  pane.repaintAt(view, { cols: 80, rows: 27 }, () => {
    expect([view.cols, view.rows]).toEqual([80, 27]);
  });
  expect([view.cols, view.rows]).toEqual([100, 42]);
  view.resize(100, 45);
  expect(host.frames).toEqual(["pane resize 100x42", "pane resize 100x45"]);
});
