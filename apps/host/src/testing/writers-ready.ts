import type { Host } from "../host-types.ts";

/** Pairing starts four writers. If teardown catches one still launching hc, its core can outlive the test (#3354). */
export async function writersReady(
  host: Pick<Host, "hostInfoSettled" | "gitFactsSettled" | "meshStatusSettled" | "meshOffersReady">,
) {
  await Promise.all([host.hostInfoSettled(), host.gitFactsSettled(), host.meshStatusSettled(), host.meshOffersReady()]);
}
