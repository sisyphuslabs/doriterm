const early: Record<string, number[]> = {};
const jobs: Promise<void>[] = [];
for (const wait of [1_000, 5_000, 30_000])
  for (let i = 0; i < 1_000; i++)
    jobs.push(
      new Promise((done) => {
        setTimeout(() => {
          const from = performance.now();
          setTimeout(() => {
            (early[wait] ??= []).push(performance.now() - (from + wait));
            done();
          }, wait);
        }, Math.random() * 6_000);
      }),
    );
await Promise.all(jobs);
for (const [wait, off] of Object.entries(early)) {
  const e = off.filter((x) => x < 0);
  console.log(
    wait,
    "ms:",
    off.length,
    "timers,",
    e.length,
    "early, earliest",
    Math.min(...off).toFixed(3),
    "ms, latest",
    Math.max(...off).toFixed(2),
  );
}
