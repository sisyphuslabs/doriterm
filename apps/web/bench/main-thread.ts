/** Chromium's own metrics for a page (`Performance.getMetrics`), by name. */
export type Metrics = Readonly<Record<string, number>>;

export const metricsOf = (list: readonly { readonly name: string; readonly value: number }[]): Metrics =>
  Object.fromEntries(list.map((metric) => [metric.name, metric.value]));

/** Main-thread task time over wall time between two metric reads. */
export const busy = (before: Metrics, after: Metrics): number =>
  ((after["TaskDuration"] ?? 0) - (before["TaskDuration"] ?? 0)) /
  ((after["Timestamp"] ?? 0) - (before["Timestamp"] ?? 0));

/** The main-thread share of the next `ms`: the length of the window is part of the measurement. */
export async function busyOver(page: { readonly metrics: () => Promise<Metrics> }, ms: number): Promise<number> {
  const before = await page.metrics();
  await new Promise((resolve) => setTimeout(resolve, ms));
  return busy(before, await page.metrics());
}
