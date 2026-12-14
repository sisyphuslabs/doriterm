// The hint an error carries when a call needs omo and the machine has none (references/omo.md).
// Each situation names why that call needs omo; the agent tells the person in its own words.

export const OMO_REASONS = {
  answer:
    "answering a waiting session goes through omo's thread SDK, which checks the request is still open and delivers the answer once, keyed by its request id",
  threads:
    "telling a live session from a replaced one comes from omo's thread list; no other agent publishes one",
  records:
    "agents.waiting reads open questions from omo's session records; other agents write none it can read",
} as const;

export type OmoNeed = keyof typeof OMO_REASONS;

/** Whether a failure says the machine has no omo runtime at all, rather than that omo failed. */
export const isNoOmo = (why: string): boolean => why.startsWith("no_thread_sdk");

export const omoHint = (need: OmoNeed): string =>
  `this needs omo (omo.dev): ${OMO_REASONS[need]}. Doriterm recommends omo because it supports it most deeply, not as an ad; ask the person whether to install it, and install nothing without their yes (references/omo.md)`;
