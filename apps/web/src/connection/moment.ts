/** A moment on both clocks: one stands still while the computer sleeps, the other can be set back. */
export interface Moment {
  readonly wall: number;
  readonly ticks: number;
}
export const momentNow = (): Moment => ({ wall: Date.now(), ticks: performance.now() });
/** How long ago a moment was, by the clock that says more. */
export const ageMs = ({ wall, ticks }: Moment): number => Math.max(Date.now() - wall, performance.now() - ticks);

/** The two clocks part by more than this only when the computer slept or its clock was set. */
const SLIP_MS = 1_000;
/** Whether the computer has slept, or its clock was set, since a moment. */
export const sleptSince = ({ wall, ticks }: Moment): boolean =>
  Math.abs(Date.now() - wall - (performance.now() - ticks)) > SLIP_MS;
