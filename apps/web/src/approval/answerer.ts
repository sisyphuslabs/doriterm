import type { HcConnection } from "@doriface/client";
import type { Answerer } from "@doriface/protocol";
import { connectionStore } from "../connection/store.ts";
import { deviceName } from "../pair/device-name.ts";

let self: Answerer | undefined;

/** This page as an answerer: its device name for people, and an id of its own, so two tabs of one browser differ. */
export function thisAnswerer(): Answerer {
  self ??= { by: deviceName(), client: crypto.randomUUID() };
  return self;
}

/**
 * Whether this page answers from another machine than the one `connection` reaches: only the loopback link stays on
 * this computer. Undefined when the connection is not one of this app's open links.
 */
export function answersFromAnotherMachine(connection: HcConnection): boolean | undefined {
  for (const { state } of connectionStore.entries()) {
    if (state.phase === "open" && state.connection === connection) return state.path !== "loopback";
  }
  return undefined;
}
