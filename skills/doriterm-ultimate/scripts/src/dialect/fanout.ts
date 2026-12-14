// The one result of a fan-out in the unified dialect (#24, section 5), for dt and herdr-bunshin
// alike. Every machine asked for lands in exactly one list, named as the roster names it.
export type FanoutResult<T, E = unknown> = {
  readonly fulfilled: readonly { readonly machine: string; readonly value: T }[];
  readonly rejected: readonly { readonly machine: string; readonly error: E }[];
  /** Always present. `reason` is the machine's roster state, or `duplicate` for a repeat dropped. */
  readonly skipped: readonly { readonly machine: string; readonly reason: string }[];
};
