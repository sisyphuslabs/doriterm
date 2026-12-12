import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rawOf } from "../src/json.ts";
import type { EndpointTransport } from "../src/bunshin/endpoint-transport.ts";
import { CapabilityUnavailableError, direct } from "../src/bunshin/errors.ts";
import type { EndpointRequest } from "../src/bunshin/wire.ts";
import { withArtifactOps } from "../endpoint/artifact-ops.ts";
import { artifactStore } from "../endpoint/artifacts.ts";
import { freshPaths, rig, table } from "./support/endpoint-rig.ts";
import { localCore } from "./support/local-core.ts";

const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const executorBox = async () => {
  const paths = freshPaths();
  const store = artifactStore(paths.state);
  const inline: unknown[] = [];
  const handlers = table({
    "fs.write": async (args) => {
      inline.push(args);
      return { path: String(rawOf(args)["path"]), bytesWritten: 0 };
    },
  });
  const parts = rig(withArtifactOps(handlers, store, "core-box"), paths);
  const sent: EndpointRequest[] = [];
  const transport: EndpointTransport = async (request) => {
    sent.push(request);
    return (await parts.dispatch(JSON.stringify(request))).reply;
  };
  const core = localCore([{ name: "box" }], {}, { executor: "auto", transport: () => transport });
  return { core, sent, inline, box: await core.bunshin.machines.get("box") };
};

const ops = (sent: readonly EndpointRequest[]): string[] =>
  sent.map((request) => (request.kind === "invoke" ? request.op : request.kind));

const noBunBox = async () => {
  const noBun = direct(new CapabilityUnavailableError("executor", "box has no Bun"));
  const core = localCore(
    [{ name: "box" }],
    {},
    { executor: "auto", transport: () => () => Promise.reject(noBun) },
  );
  return { core, box: await core.bunshin.machines.get("box") };
};

describe("write on a machine whose executor runs", () => {
  test("content above 64 KiB goes to the store first and fs.write names it", async () => {
    const { core, box, sent, inline } = await executorBox();
    const bytes = new Uint8Array(70_000).map((_, at) => (at * 7) % 256);
    const path = join(core.home("box"), "big.bin");

    const written = await box.files.write(path, bytes);
    const call = sent.find((request) => request.kind === "invoke");

    expect(written).toEqual({ path, bytes: bytes.length });
    expect(digest(readFileSync(path))).toBe(digest(bytes));
    expect(ops(sent)).toEqual(["artifact.put", "fs.write"]);
    expect(rawOf(call?.kind === "invoke" ? call.args : undefined)["artifact"]).toMatchObject({
      sha256: digest(bytes),
      size: bytes.length,
    });
    expect(inline).toEqual([]);
  });

  test("small content travels inline as base64, and a ReadHandle goes by reference", async () => {
    const { core, box, sent, inline } = await executorBox();
    const path = join(core.home("box"), "small.txt");
    const handle = {
      sha256: digest(Buffer.from("hi")),
      size: 2,
      fetch: () => new Blob(["hi"]).stream(),
    };

    await box.files.write(path, "hi");
    await box.files.write(path, handle);

    expect(inline).toEqual([{ path, bytes: "aGk=", create_parent_dirs: true }]);
    expect(ops(sent)).toEqual(["fs.write", "artifact.put", "fs.write"]);
    expect(readFileSync(path, "utf8")).toBe("hi");
  });

  test("the machine advertises bunshin's artifact-write feature", async () => {
    const { box } = await executorBox();
    const off = await localCore().bunshin.machines.get("box");

    expect(box.protocolFeatures).toContain("artifact-write");
    expect(off.protocolFeatures).not.toContain("artifact-write");
  });
});

describe("a machine without Bun", () => {
  test("write stays on the caller side and uploads nothing", async () => {
    const { core, box } = await noBunBox();
    const home = core.home("box");
    const bytes = new Uint8Array(70_000).fill(9);

    await box.files.write(join(home, "big.bin"), bytes);

    expect(digest(readFileSync(join(home, "big.bin")))).toBe(digest(bytes));
  });
});
