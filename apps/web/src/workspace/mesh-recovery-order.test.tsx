import type { HcConnection } from "@doriface/client";
import type { MeshUplink } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FakeCore } from "../roster/fake-core.test-support.ts";
import { type RecoveryStep, useMeshRecovery } from "./mesh-recovery.ts";
import { installPushStackDom } from "./push-stack-test-dom.ts";

test("the outage stays visible across a cleared first join; only the ready replacement offers retry", async () => {
  const dom = installPushStackDom();
  const root = createRoot(dom.container as unknown as Element);
  const core = new FakeCore();
  const old = core.connection() as unknown as HcConnection;
  const next = core.connection() as unknown as HcConnection;
  const stopped: MeshUplink = { state: "stopped", reason: "4409", since: new Date(0).toISOString() };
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
    await act(() => root.render(<Bar connection={old} uplink={stopped} />));
    expect(restarts).toBe(1);
    await act(async () => {
      ack.resolve();
      await ack.promise;
    });
    await act(() => root.render(<Bar connection={old} />));
    expect(step).toBe("restarting");
    await act(() => root.render(<Bar connection={next} />));
    expect(step).toBe("restarting");
    await act(() => root.render(<Bar connection={next} uplink={stopped} />));
    expect(step).toBe("retry");
    expect(restarts).toBe(1);
  } finally {
    await act(() => root.render(<Bar connection={next} uplink={{ ...stopped, state: "up" }} />));
    await act(() => root.unmount());
    dom.cleanup();
  }
});
