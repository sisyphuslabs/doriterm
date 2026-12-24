import { byDeadline } from "@doriface/mesh/join";
import { BootState } from "../connection/boot-state.ts";
import { guardedLocalStorage } from "../storage/guarded.ts";

/** Set once this device has nothing to ask; the desktop app keeps the choice itself in its main process, read too late. */
const ASKED_KEY = "doriface.telemetry.asked.v1";
/** How long a first screen waits for the question; one that comes later still opens, over the screen. */
const QUESTION_LIMIT_MS = 2_000;

export const noteAsked = (): void => guardedLocalStorage().setItem(ASKED_KEY, "1");

/** Settled once the question can be drawn with the first screen, never over a button already shown (#5210). */
export const firstQuestion = new BootState();

/** A device that was asked before starts at once; any other start waits until `load` has the question, but not for long. */
export async function readFirstQuestion(load: () => Promise<unknown>): Promise<void> {
  if (guardedLocalStorage().getItem(ASKED_KEY) === null) {
    await byDeadline(load(), Date.now() + QUESTION_LIMIT_MS, "the question about diagnostics is late").catch(
      (error: unknown) => console.error(`telemetry consent: ${String(error)}`),
    );
  }
  firstQuestion.settle();
}
