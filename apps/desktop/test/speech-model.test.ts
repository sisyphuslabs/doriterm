import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { PROGRESS_MS } from "../src/main/speech-model.ts";
import { CONTENT, FILES, ModelBench, TOTAL } from "./speech-model-fakes.ts";

describe("downloading the speech model (#749)", () => {
  test("both files are checked, kept under their own names, and counted together", async () => {
    using bench = new ModelBench();
    expect(bench.store.state).toEqual({ state: "absent", total: TOTAL });
    await bench.store.download();
    expect(bench.store.state).toEqual({ state: "ready", total: TOTAL });
    expect(readdirSync(bench.dir).toSorted()).toEqual([FILES.model.name, FILES.vad.name]);
    expect(readFileSync(bench.path("model"), "utf8")).toBe(CONTENT.model);
    expect(await bench.store.verified()).toEqual({ model: bench.path("model"), vad: bench.path("vad") });
    expect(bench.states).toEqual([
      { state: "downloading", received: 0, total: TOTAL },
      { state: "ready", total: TOTAL },
    ]);
  });

  test("the page hears of progress once per interval, however many chunks arrive", async () => {
    using bench = new ModelBench();
    const ticks = [0, PROGRESS_MS - 1, PROGRESS_MS, PROGRESS_MS + 1];
    bench.serve = async (url) => {
      if (url === FILES.vad.url) return new Response(CONTENT.vad);
      const chunks = ["the", " ", "wor", "ds"].map((text) => new TextEncoder().encode(text));
      return new Response(
        new ReadableStream({
          pull(controller) {
            const chunk = chunks.shift();
            if (chunk === undefined) return controller.close();
            controller.enqueue(chunk);
          },
        }),
      );
    };
    // One clock reading per step: the start, the vad file, then the four chunks.
    const clock = [0, 0, ...ticks];
    bench.now = () => clock.shift() ?? 0;
    await bench.store.download();
    expect(bench.states).toEqual([
      { state: "downloading", received: 0, total: TOTAL },
      { state: "downloading", received: CONTENT.vad.length + "the wor".length, total: TOTAL },
      { state: "ready", total: TOTAL },
    ]);
  });

  test.each([
    ["the right size and the wrong hash", "the w0rds"],
    ["too few bytes", "the"],
    ["too many bytes", "the words and more"],
  ])("a file with %s is deleted and fails; the good one is kept", async (_what, content) => {
    using bench = new ModelBench();
    bench.served.set(FILES.model.url, content);
    await bench.store.download();
    expect(bench.store.state).toEqual({ state: "failed", total: TOTAL });
    expect(readdirSync(bench.dir)).toEqual([FILES.vad.name]);
  });

  test("a network failure or an HTTP error fails, and trying again downloads only what is missing", async () => {
    using bench = new ModelBench();
    const online = bench.serve;
    bench.serve = async () => {
      throw new TypeError("net::ERR_INTERNET_DISCONNECTED");
    };
    await bench.store.download();
    expect(bench.store.state.state).toBe("failed");
    bench.serve = async (url, signal) =>
      url === FILES.model.url ? new Response("busy", { status: 503 }) : online(url, signal);
    await bench.store.download();
    expect(bench.store.state.state).toBe("failed");
    bench.serve = online;
    await bench.store.download();
    expect(bench.store.state.state).toBe("ready");
    expect(bench.requests).toEqual([FILES.vad.url, FILES.vad.url, FILES.model.url, FILES.model.url]);
  });

  test("a download that stops arriving fails instead of holding the next one back", async () => {
    using bench = new ModelBench();
    const asked = Promise.withResolvers<void>();
    bench.serve = (_url, signal) => {
      const { promise, reject } = Promise.withResolvers<Response>();
      signal.addEventListener("abort", () => reject(signal.reason));
      asked.resolve();
      return promise;
    };
    const stalled = bench.store.download();
    await asked.promise;
    bench.timers.fire();
    await stalled;
    expect(bench.store.state.state).toBe("failed");
    expect(bench.timers.pending.size).toBe(0);
  });

  test("two requests start one download, and one after it is done starts none", async () => {
    using bench = new ModelBench();
    await Promise.all([bench.store.download(), bench.store.download()]);
    await bench.store.download();
    expect(bench.requests).toEqual([FILES.vad.url, FILES.model.url]);
  });
});

describe("the speech model on disk", () => {
  test("a restart finds a finished download without the network", async () => {
    using bench = new ModelBench();
    await bench.store.download();
    expect(bench.restart().state).toEqual({ state: "ready", total: TOTAL });
    expect(bench.requests).toHaveLength(2);
  });

  test("a restart after half a download keeps the verified file and downloads the other", async () => {
    using bench = new ModelBench();
    bench.served.set(FILES.model.url, "nope");
    await bench.store.download();
    bench.served.set(FILES.model.url, CONTENT.model);
    bench.requests.length = 0;
    const store = bench.restart();
    expect(store.state.state).toBe("absent");
    await store.download();
    expect(store.state.state).toBe("ready");
    expect(bench.requests).toEqual([FILES.model.url]);
  });

  test("an altered file is refused before a start, deleted, and downloaded again", async () => {
    using bench = new ModelBench();
    await bench.store.download();
    writeFileSync(bench.path("model"), "the w0rds");
    const store = bench.restart();
    expect(await store.verified()).toBeUndefined();
    expect(bench.states.at(-1)).toEqual({ state: "absent", total: TOTAL });
    expect(readdirSync(bench.dir)).toEqual([FILES.vad.name]);
    await store.download();
    expect(await store.verified()).toBeDefined();
  });
});
