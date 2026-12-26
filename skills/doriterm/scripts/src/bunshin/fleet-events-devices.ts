import type { Schedule } from "../schedule.ts";
import type { Seat } from "./roster.ts";

export const DEVICE_POLL_MS = 5_000;

export type DeviceChange = {
  readonly machineId: string;
  readonly payload: Readonly<Record<string, unknown>>;
};

/**
 * The device events one roster reading implies against the one before, in bunshin's shapes: a
 * machine that appeared or changed is `{ machineId, alias, online }` (hub-node
 * socket-registry.ts:262, hub-core agent-status.ts:223); one that left is `{ machineId, alias,
 * online: false, removed: true }` (hub-core account-mesh-service.ts:224).
 */
export const deviceChanges = (
  before: readonly Seat[],
  after: readonly Seat[],
): readonly DeviceChange[] => {
  const old = new Map(before.map((seat) => [seat.id, seat]));
  const now = new Map(after.map((seat) => [seat.id, seat]));
  const changes: DeviceChange[] = [];
  for (const seat of after) {
    const was = old.get(seat.id);
    if (was !== undefined && was.online === seat.online && was.alias === seat.alias) continue;
    changes.push({
      machineId: seat.id,
      payload: { machineId: seat.id, alias: seat.alias, online: seat.online },
    });
  }
  for (const seat of before) {
    if (now.has(seat.id)) continue;
    changes.push({
      machineId: seat.id,
      payload: { machineId: seat.id, alias: seat.alias, online: false, removed: true },
    });
  }
  return changes;
};

export type RosterWatchOptions = {
  readonly seats: () => Promise<readonly Seat[]>;
  readonly schedule: Schedule;
  /** Every reading, the first one included. */
  readonly onSeats: (seats: readonly Seat[]) => void;
  /** Each change after the first reading. */
  readonly onChange: (change: DeviceChange) => void;
  /** The first failed reading of a run of them. */
  readonly report: (error: unknown) => void;
  /** No future tick exists after registration fails; the source ends its consumers. */
  readonly onScheduleFailure?: () => void;
  readonly intervalMs?: number;
};

/**
 * hc streams terminal changes, not machine ones, so machines are watched by reading the roster
 * again every few seconds and comparing.
 */
export const rosterWatch = (options: RosterWatchOptions) => {
  let open = true;
  let cancel = (): void => undefined;
  let last: readonly Seat[] | undefined;
  let failing = false;

  const tick = async (): Promise<void> => {
    if (!open) return;
    try {
      const seats = await options.seats();
      if (!open) return;
      failing = false;
      if (last !== undefined) {
        for (const change of deviceChanges(last, seats)) {
          if (!open) return;
          options.onChange(change);
        }
      }
      if (!open) return;
      last = seats;
      options.onSeats(seats);
    } catch (error) {
      if (!open) return;
      if (!failing) options.report(error);
      failing = true;
    }
    if (open) {
      try {
        const disarm = options.schedule(options.intervalMs ?? DEVICE_POLL_MS, () => void tick());
        if (open) cancel = disarm;
        else disarm();
      } catch (error) {
        const registrationFailed = open;
        if (registrationFailed) open = false;
        let failure = error;
        try {
          if (registrationFailed) options.onScheduleFailure?.();
        } catch (cleanupError) {
          failure = new AggregateError([error, cleanupError], "Failed to stop the roster watch");
        }
        options.report(failure);
      }
    }
  };

  void tick();
  return {
    stop: (): void => {
      open = false;
      cancel();
    },
  };
};
