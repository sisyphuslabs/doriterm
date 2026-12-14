import { describe, expect, test } from "bun:test";
import { resolveEnvelope } from "../src/bunshin/durable-result.ts";
import {
  CapabilityUnavailableError,
  DurableResultEnvelopeError,
  HubTransportError,
} from "../src/bunshin/errors.ts";
import {
  requestIdFor,
  type ArtifactReadRequest,
  type EndpointRequest,
} from "../src/bunshin/wire.ts";
import { fakeEndpoint, FakeOpError, type FakeOp } from "./support/fake-endpoint.ts";
import { localCore } from "./support/local-core.ts";

const BIG = { rows: Array.from({ length: 40 }, (_, index) => ({ index, text: "x".repeat(50) })) };

const caught = (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => "resolved",
    (error: unknown) => error,
  );

const reads = (requests: readonly EndpointRequest[]): ArtifactReadRequest[] =>
  requests.filter((request): request is ArtifactReadRequest => request.kind === "artifact.read");

const client = async (ops: Readonly<Record<string, FakeOp>>, polls = 0, chunkBytes = 512) => {
  const endpoint = fakeEndpoint("core-box", ops, { polls, chunkBytes });
  const core = localCore(
    [{ name: "box" }],
    {},
    {
      executor: "auto",
      transport: endpoint.factory,
      now: () => endpoint.clock.now,
    },
  );
  return { core, endpoint, box: await core.bunshin.machines.get("box") };
};

describe("a result above the inline limit", () => {
  test("an invoke resolves its envelope through artifact reads, chunk by chunk", async () => {
    const holder: { envelope?: unknown } = {};
    const { endpoint, box } = await client({ "fs.list": () => holder.envelope });
    holder.envelope = endpoint.envelope(BIG);

    const value = await box.invoke("fs.list", { path: "/" });
    const offsets = reads(endpoint.requests).map((request) => request.offset);

    expect(value).toEqual(BIG);
    expect(offsets.length).toBeGreaterThan(2);
    expect(offsets).toEqual(offsets.map((_, index) => index * 512));
  });

  test("a size that does not match is refused", async () => {
    const endpoint = fakeEndpoint("core-box", {}, { chunkBytes: 512 });
    const envelope = endpoint.envelope(BIG, { size: 10 });
    const shorter = endpoint.envelope({ small: 1 }, { size: 999 });

    const over = await caught(resolveEnvelope(endpoint.transport, envelope));
    const under = await caught(resolveEnvelope(endpoint.transport, shorter));

    expect(over).toBeInstanceOf(DurableResultEnvelopeError);
    expect(under).toBeInstanceOf(DurableResultEnvelopeError);
    expect(under instanceof Error ? under.message : "").toContain("artifact size mismatch");
  });

  test("bytes whose digest does not match are refused", async () => {
    const endpoint = fakeEndpoint("core-box");
    const envelope = endpoint.envelope({ a: 1 }, { sha256: "a".repeat(64) });

    const thrown = await caught(resolveEnvelope(endpoint.transport, envelope));

    expect(thrown).toBeInstanceOf(DurableResultEnvelopeError);
    expect(thrown instanceof Error ? thrown.message : "").toContain("artifact digest mismatch");
  });

  test("a value that is no envelope is handed back as it is", async () => {
    const endpoint = fakeEndpoint("core-box");

    const value = await resolveEnvelope(endpoint.transport, { bodyArtifact: 1, other: 2 });

    expect(value).toEqual({ bodyArtifact: 1, other: 2 });
    expect(endpoint.requests).toEqual([]);
  });
});

describe("resultOf", () => {
  test("answers in-flight, then terminal with an envelope as it is, then resolves it apart", async () => {
    const holder: { envelope?: unknown } = {};
    const { core, endpoint } = await client({ "fs.list": () => holder.envelope }, 2);
    holder.envelope = endpoint.envelope(BIG);
    const requestId = requestIdFor("core-box", "0198a8f0-0000-7000-8000-000000000001");
    await endpoint.transport({
      kind: "invoke",
      wire: 1,
      requestId,
      op: "fs.list",
      taskId: "t",
      opSeq: 0,
      opId: "o",
      effect: "read",
      taskScoped: false,
      waitMs: 0,
    });

    const first = await core.bunshin.resultOf(requestId);
    const second = await core.bunshin.resultOf(requestId);
    const resolved = await core.bunshin.resolveDurableResult(
      second.state === "terminal" ? second.result : undefined,
    );

    expect(first).toEqual({ state: "in-flight" });
    expect(second).toEqual({ state: "terminal", result: holder.envelope });
    expect(resolved).toEqual(BIG);
  });

  test("an unknown, expired or malformed id rejects result_not_found with the id", async () => {
    const { core } = await client({});
    const unknown = requestIdFor("core-box", "0198a8f0-0000-7000-8000-000000000002");

    const failures = await Promise.all(
      [
        unknown,
        "not-a-request-id",
        requestIdFor("gone", "0198a8f0-0000-7000-8000-000000000003"),
      ].map((id) => caught(core.bunshin.resultOf(id))),
    );

    expect(
      failures.map((error) =>
        error instanceof HubTransportError ? [error.code, error.message, error.requestId] : [],
      ),
    ).toEqual([
      [
        "result_not_found",
        "hub transport error [result_not_found]: durable result is unknown or expired",
        unknown,
      ],
      [
        "result_not_found",
        "hub transport error [result_not_found]: durable result is unknown or expired",
        "not-a-request-id",
      ],
      [
        "result_not_found",
        "hub transport error [result_not_found]: durable result is unknown or expired",
        requestIdFor("gone", "0198a8f0-0000-7000-8000-000000000003"),
      ],
    ]);
  });

  test("a failed op rejects with its wire code, as bunshin's results route does", async () => {
    const { core, endpoint, box } = await client({
      "fs.stat": () => {
        throw new FakeOpError({ code: "invocation_failed", message: "ENOENT" });
      },
    });
    await caught(box.invoke("fs.stat", { path: "/none" }));
    const requestId = endpoint.requests[0]?.kind === "invoke" ? endpoint.requests[0].requestId : "";

    const thrown = await caught(core.bunshin.resultOf(requestId));

    expect(thrown instanceof HubTransportError ? [thrown.code, thrown.requestId] : []).toEqual([
      "invocation_failed",
      requestId,
    ]);
  });

  test("with the executor off, resultOf is refused directly", async () => {
    const core = localCore();

    const thrown = await caught(
      core.bunshin.resultOf(requestIdFor("core-box", "0198a8f0-0000-7000-8000-000000000004")),
    );

    expect(thrown).toBeInstanceOf(CapabilityUnavailableError);
  });
});
