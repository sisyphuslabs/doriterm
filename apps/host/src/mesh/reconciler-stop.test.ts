import { expect, test } from "bun:test";
import { Reconciler } from "./reconciler.ts";
import { FakeClock, settle } from "./testing/fake-clock.ts";
import { FakeMachines, hcError } from "./testing/fake-machines.ts";
import { peer } from "./testing/mesh-peers.ts";

const [self, b, c] = [peer("a"), peer("b"), peer("c")];
const view = { members: [self, b], revoked: [] };

/** A due callback may have left the timer queue before the host cancels it. */
class RetryClock extends FakeClock {
  readonly pending = new Set<() => void>();
  readonly due: (() => void)[] = [];
  hold = false;

  override after(ms: number, run: () => void): () => void {
    const fire = (): void => {
      this.pending.delete(fire);
      if (this.hold) this.due.push(run);
      else run();
    };
    this.pending.add(fire);
    const cancel = super.after(ms, fire);
    return () => {
      this.pending.delete(fire);
      cancel();
    };
  }
}

function fixture(reservation?: Promise<void>) {
  const clock = new RetryClock();
  const machines = new FakeMachines(clock);
  machines.failAdds.set("b", [hcError("invalid_params")]);
  const reconciler = new Reconciler({
    machines,
    clock,
    program: "/opt/doriface-host",
    stateDir: "/state",
    selfHostId: self.hostId,
    log: () => undefined,
    reserve: async (id) => {
      if (id === c.hostId) await reservation;
      return { ok: true, failed: () => undefined };
    },
  });
  return { clock, machines, reconciler };
}

test("a reservation finishing after stop cannot rearm a stuck member's retry (#4579)", async () => {
  const reservation = Promise.withResolvers<void>();
  const { clock, machines, reconciler } = fixture(reservation.promise);
  void reconciler.reconcile({ members: [self, b, c], revoked: [] });
  await settle();
  expect(reconciler.status.get(b.hostId)?.state).toBe("stuck");
  reconciler.stop();
  reservation.resolve();
  await reconciler.idle();
  const retained = clock.pending.size;
  const before = machines.calls.length;
  await clock.advance(600_000);
  expect({ retained, calls: machines.calls.slice(before) }).toEqual({ retained: 0, calls: [] });
});

test("stop cancels an armed stuck retry rather than leaving it to expire", async () => {
  const { clock, machines, reconciler } = fixture();
  await reconciler.reconcile(view);
  expect(clock.pending.size).toBe(1);
  reconciler.stop();
  expect(clock.pending.size).toBe(0);
  await clock.advance(600_000);
  expect(machines.calls).toEqual(["0 add b"]);
});

async function dequeuedRetry() {
  const { clock, machines, reconciler } = fixture();
  clock.hold = true;
  await reconciler.reconcile(view);
  await clock.advance(600_000);
  const [retry] = clock.due;
  if (retry === undefined) throw new Error("the stuck retry did not become due");
  return { machines, reconciler, retry };
}

test("a callback already due when the host stops cannot restore its old view", async () => {
  const { machines, reconciler, retry } = await dequeuedRetry();
  reconciler.stop();
  retry();
  await reconciler.idle();
  expect(machines.calls).toEqual(["0 add b"]);
});

test("a due retry coalesces with the newest view, not the view that armed it", async () => {
  const { machines, reconciler, retry } = await dequeuedRetry();
  void reconciler.reconcile({ members: [self, { ...b, name: "next" }], revoked: [] });
  retry();
  await reconciler.idle();
  expect(machines.calls).toEqual(["0 add b", "600000 add next"]);
});

test("a live stuck member keeps one ten-minute retry until it succeeds", async () => {
  const { clock, machines, reconciler } = fixture();
  machines.failAdds.set("b", [hcError("invalid_params"), hcError("invalid_params")]);
  await reconciler.reconcile(view);
  await reconciler.reconcile(view);
  expect(clock.pending.size).toBe(1);
  await clock.advance(1_200_000);
  expect(machines.calls).toEqual(["0 add b", "600000 add b", "1200000 add b"]);
  expect(clock.pending.size).toBe(0);
});
