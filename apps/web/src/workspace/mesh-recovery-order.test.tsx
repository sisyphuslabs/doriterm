import type { HcConnection } from "@doriface/client";
import type { MeshUplink } from "@doriface/protocol";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { openMemberConnection } from "../settings/member.test-support.ts";
import { type MeshRecovery, type RecoveryStep, useMeshRecovery } from "./mesh-recovery.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const stopped: MeshUplink = { state: "stopped", reason: "4409", since: new Date(0).toISOString() };
const up: MeshUplink = { ...stopped, state: "up", reason: null };

test("the outage stays visible across a cleared first join; only the ready replacement offers retry", async () => {
  const root = createRoot(document.createElement("div"));
  const [old, next] = await Promise.all([openMemberConnection(), openMemberConnection()]);
  const ack = Promise.withResolvers<void>();
  let restarts = 0;
  const restart = () => {
    restarts++;
    return ack.promise;
  };
  let step: RecoveryStep | undefined;
  function Bar({ connection, uplink }: { connection: HcConnection; uplink?: MeshUplink }) {
    step = useMeshRecovery(connection, uplink, uplink?.state === "stopped", restart).step;
    return null;
  }
  try {
    await act(async () => root.render(<Bar connection={old} uplink={stopped} />));
    expect(restarts).toBe(1);
    await act(async () => {
      ack.resolve();
      await ack.promise;
    });
    await act(async () => root.render(<Bar connection={old} />));
    expect(step).toBe("restarting");
    await act(async () => root.render(<Bar connection={next} />));
    expect(step).toBe("restarting");
    await act(async () => root.render(<Bar connection={next} uplink={stopped} />));
    expect(step).toBe("retry");
    expect(restarts).toBe(1);
  } finally {
    await act(async () => root.render(<Bar connection={next} uplink={up} />));
    await act(async () => root.unmount());
    old.close();
    next.close();
  }
});

test("a late failure cannot settle the next outage or leak its error across a remount", async () => {
  const root = createRoot(document.createElement("div"));
  const [old, next, last] = await Promise.all([openMemberConnection(), openMemberConnection(), openMemberConnection()]);
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  let restarts = 0;
  const restart = () => {
    restarts++;
    if (restarts === 1) return first.promise;
    if (restarts === 2) return second.promise;
    return Promise.resolve();
  };
  let current: MeshRecovery | undefined;
  function Bar({ connection, uplink }: { readonly connection: HcConnection; readonly uplink: MeshUplink }) {
    current = useMeshRecovery(connection, uplink, uplink.state === "stopped", restart);
    return null;
  }
  const show = async (connection: HcConnection, uplink: MeshUplink, key = 0) => {
    await act(async () => root.render(<Bar key={key} connection={connection} uplink={uplink} />));
    if (!current) throw new Error("Missing recovery state");
    return current;
  };
  try {
    await show(old, stopped);
    await show(next, up);
    await show(next, stopped);
    expect(restarts).toBe(2);
    await act(async () => first.reject(new Error("retired host")));
    expect((await show(next, stopped)).failure).toBeNull();
    expect((await show(last, stopped, 1)).step).toBe("restarting");
    await act(async () => second.reject(new Error("current host")));
    const failed = await show(last, stopped, 2);
    expect(failed.failure).toBe("current host");
    expect(failed.step).toBe("retry");
    expect(restarts).toBe(2);
    await act(async () => {
      await Promise.all([failed.retry(), failed.retry()]);
    });
    expect(restarts).toBe(3);
    const retried = await show(last, stopped, 2);
    expect(retried.failure).toBeNull();
    expect(retried.step).toBe("restarting");
  } finally {
    await show(next, up);
    await act(async () => root.unmount());
    old.close();
    next.close();
    last.close();
  }
});
