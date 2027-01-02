/** Past this many nodes the orbit splits into two staggered bands, as GOAT's does. */
export const BANDS_PAST = 14;
export const MAX_RY = 230;
export const MAX_RY_BANDED = 275;

interface Metrics {
  readonly node: number;
  readonly hub: number;
  readonly local: number;
  readonly lock: number;
  readonly labelH: number;
  /** One line of a label: its name alone (devices-map.css `.dmap-label` line-height). */
  readonly nameH: number;
  readonly charW: number;
  readonly maxChars: number;
  /** The widest count badge ("99+") and its height (devices-map.css `.dmap-count`). */
  readonly badgeW: number;
  readonly badgeH: number;
}

export const WIDE: Metrics = {
  node: 19,
  hub: 28,
  local: 15,
  lock: 6,
  labelH: 30,
  nameH: 15,
  charW: 7,
  maxChars: 22,
  badgeW: 24,
  badgeH: 16,
};
export const COMPACT: Metrics = {
  node: 13,
  hub: 20,
  local: 11,
  lock: 5,
  labelH: 13,
  nameH: 12,
  charW: 5.6,
  maxChars: 10,
  badgeW: 21,
  badgeH: 13,
};
