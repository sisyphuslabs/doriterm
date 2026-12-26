/**
 * Opens the page at the URL given in a real browser and prints the scenario it publishes, as JSON. A process of its own:
 * a browser takes the environment its process started with, the scratch home included, and there is no other way to set it.
 */
/** navigate() can settle before the module script runs, so wait for the entry to publish its result. */
const AWAIT_SCENARIO = `new Promise((resolve) => {
  if ("ghosttyScenario" in globalThis) resolve(globalThis.ghosttyScenario);
  else addEventListener("ghostty-scenario", () => resolve(globalThis.ghosttyScenario), { once: true });
})`;
/**
 * Each phase has its own deadline, inside the test's, so a browser slow to start reads as a launch problem and a page
 * that never publishes reads as the scenario's (#1002): one run sat out the whole 60 s ceiling with no word of which.
 * The deadlines catch a stall, not a slow machine: a browser that starts in 3.6 s took 41 s to load and 17 s to publish
 * with the test held to 3% of a core, and a saturated hosted runner ran out the old 30 s on a start alone (#2020).
 */
const LOAD_MS = 120_000;
const SCENARIO_MS = 60_000;
function within<T>(phase: string, ms: number, work: Promise<T>): Promise<T> {
  const { promise: late, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new Error(`${phase} did not finish within ${ms / 1000} s`)), ms);
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

const url = Bun.argv[2];
if (url === undefined) throw new Error("webview-scenario wants the page's URL");
try {
  await using view = new Bun.WebView({ width: 800, height: 600 });
  await within("starting the browser and loading the page", LOAD_MS, view.navigate(url));
  console.log(JSON.stringify(await within("the page's scenario", SCENARIO_MS, view.evaluate(AWAIT_SCENARIO))));
} finally {
  // Disposing a view closes only its page; the browser itself is shut down here, or it outlives the run (#3231).
  await Bun.WebView.closeAll();
}
