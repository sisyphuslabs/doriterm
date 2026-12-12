import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RESTART_EXIT_CODE, WIRE_VERSION } from "../src/bunshin/wire.ts";
import { invokeRequest } from "./support/endpoint-rig.ts";
import { call, endpointEnv, endStarted, serve, socketOf } from "./support/endpoint-procs.ts";

const ping = { kind: "ping", wire: WIRE_VERSION };

describe("serve and call as processes", () => {
  test("a ping and a result lookup round-trip; an invoke with no hc core settles invocation_failed", async () => {
    const env = endpointEnv();
    const worker = serve(env);
    try {
      expect(await worker.ready).toStartWith("READY ");
      expect(statSync(socketOf(env)).mode & 0o777).toBe(0o600);
      const pinged = await call(env, ping);
      expect(pinged).toMatchObject({
        code: 0,
        reply: { ok: true, kind: "ping", worker: { machineId: "m1", wire: WIRE_VERSION } },
      });

      const request = invokeRequest({
        op: "fs.stat",
        args: { path: "/" },
        effect: "read",
        waitMs: 5000,
      });
      const failed = {
        state: "terminal",
        settled: { ok: false, error: { code: "invocation_failed" } },
      };
      expect((await call(env, request)).reply).toMatchObject({ ok: true, outcome: failed });
      const lookup = {
        kind: "result",
        wire: WIRE_VERSION,
        requestId: request.requestId,
        waitMs: 0,
      };
      expect((await call(env, lookup)).reply).toMatchObject({
        ok: true,
        kind: "result",
        outcome: failed,
      });
      const unknown = { ...lookup, requestId: invokeRequest().requestId };
      expect((await call(env, unknown)).reply).toMatchObject({
        ok: false,
        error: { code: "result_not_found" },
      });

      worker.proc.kill("SIGTERM");
      expect(await worker.proc.exited).toBe(0);
      expect(existsSync(socketOf(env))).toBe(false);
    } finally {
      endStarted(worker.proc);
    }
  });

  test("call with no worker prints worker_down and exits 0", async () => {
    const env = endpointEnv();
    expect(await call(env, ping)).toMatchObject({
      code: 0,
      reply: { ok: false, error: { code: "worker_down" } },
    });
  });

  test("a second serve on the same folder exits 0 and leaves the first answering", async () => {
    const env = endpointEnv();
    const first = serve(env);
    let second: ReturnType<typeof serve> | undefined;
    try {
      expect(await first.ready).toStartWith("READY ");
      second = serve(env);
      expect(await second.ready).toContain("already answers");
      expect(await second.proc.exited).toBe(0);
      expect((await call(env, ping)).reply).toMatchObject({
        ok: true,
        worker: { pid: first.proc.pid },
      });
    } finally {
      endStarted(first.proc);
      if (second !== undefined) endStarted(second.proc);
    }
  });

  test("agent.restart answers, then serve exits 75 and removes its socket", async () => {
    const env = endpointEnv();
    const worker = serve(env);
    try {
      await worker.ready;
      const restart = invokeRequest({ op: "agent.restart", args: { reason: "test" } });
      expect((await call(env, restart)).reply).toMatchObject({
        ok: true,
        outcome: { settled: { ok: true, result: { pid: worker.proc.pid } } },
      });
      expect(await worker.proc.exited).toBe(RESTART_EXIT_CODE);
      expect(existsSync(socketOf(env))).toBe(false);
    } finally {
      endStarted(worker.proc);
    }
  });

  test("a reply larger than a pipe's buffer reaches the caller whole", async () => {
    const env = endpointEnv();
    const bytes = new Uint8Array(200_000).map((_, at) => at % 251);
    const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    const folder = join(env["XDG_STATE_HOME"] ?? "", "herdr-bunshin", "endpoint", "artifacts");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, sha256), bytes, { mode: 0o600 });
    const worker = serve(env);
    try {
      await worker.ready;
      const read = {
        kind: "artifact.read",
        wire: WIRE_VERSION,
        sha256,
        offset: 0,
        length: 200_000,
      };
      const answered = await call(env, read);
      const base64 = typeof answered.reply["base64"] === "string" ? answered.reply["base64"] : "";
      const got = new Uint8Array(Buffer.from(base64, "base64"));
      expect(answered.code).toBe(0);
      expect(got.length).toBe(200_000);
      expect(new Bun.CryptoHasher("sha256").update(got).digest("hex")).toBe(sha256);
    } finally {
      endStarted(worker.proc);
    }
  });
});
