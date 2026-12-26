/** A live app → guard wrapper → host chain. Helpers can inherit the host's command line (#4406). */
export function liveHostPids(main: number, launches: string, processes: string): number[] {
  const parents = new Map<number, number>();
  for (const line of processes.split("\n")) {
    const row = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
    if (row) parents.set(Number(row[1]), Number(row[2]));
  }
  const hosts: number[] = [];
  for (const line of launches.split("\n")) {
    const row = /^(\d+) (\d+)$/.exec(line);
    if (!row) continue;
    const wrapper = Number(row[1]);
    const host = Number(row[2]);
    if (parents.get(wrapper) === main && parents.get(host) === wrapper) hosts.push(host);
  }
  return hosts;
}
