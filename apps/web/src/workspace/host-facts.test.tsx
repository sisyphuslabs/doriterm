import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { type HcEvent, HOST_INFO_DOC, type MachineView } from "@doriface/protocol";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { rosterFor } from "../roster/rosters.ts";
import { useHostInfos } from "./host-facts.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

beforeEach(() => localStorage.clear());

const refuse = (): never => {
  throw new DOMException("storage is blocked", "SecurityError");
};

type Answer = PromiseWithResolvers<{ readonly value: unknown; readonly version: number }>;

const unanswered = new Promise<never>(() => undefined);

/** A core whose every read of a host's document waits for the test to answer it, and whose events the test sends. */
function heldCore(id: string) {
  const asked = new Map<string | undefined, Answer[]>();
  let hear: ((event: HcEvent) => void) | undefined;
  const connection = {
    hello: { core: { id, name: "core" } },
    closed: false,
    subscribe: async () => ({
      snapshot: { terminals: [] },
      onSnapshot: () => undefined,
      onEvent: (listener: (event: HcEvent) => void) => {
        hear = listener;
      },
      onClose: () => undefined,
      close: () => undefined,
    }),
    call: (_method: string, params: { readonly name?: string; readonly on?: string } = {}) => {
      if (params.name !== HOST_INFO_DOC) return unanswered;
      const answer: Answer = Promise.withResolvers();
      asked.set(params.on, [...(asked.get(params.on) ?? []), answer]);
      return answer.promise;
    },
  } as unknown as HcConnection;
  const says = (machine: string | undefined, read: number, release: string): Promise<void> =>
    act(async () => {
      const answer = asked.get(machine)?.[read];
      if (answer === undefined) throw new Error(`read ${read} of ${machine ?? "this machine"} was not asked`);
      answer.resolve({ value: { v: 1, os: "linux", release }, version: read + 1 });
    });
  /** This machine's host wrote its document again. */
  const rewritten = (): Promise<void> =>
    act(async () => hear?.({ type: "doc", seq: 1, data: { name: HOST_INFO_DOC, version: 2 } } as HcEvent));
  return { connection, says, rewritten };
}

const box: MachineView = { name: "box", id: "id-box", state: "connected" } as MachineView;
const views = [box];

async function mounted(connection: HcConnection) {
  const container = document.createElement("div");
  const root = createRoot(container);
  function Releases() {
    const hostOf = useHostInfos(connection, views);
    return `${hostOf(null)?.release ?? "-"} ${hostOf("box")?.release ?? "-"}`;
  }
  // As in the workspace, whose lists keep the core's feed open; its first snapshot is a gap, which asks for every host again.
  const release = rosterFor(connection).subscribe(() => undefined);
  await act(async () => root.render(<Releases />));
  const unmount = async (): Promise<void> => {
    await act(async () => root.unmount());
    release();
  };
  return { shown: () => container.textContent, unmount };
}

test("a host's newer document is not replaced by an older read another machine held up", async () => {
  const { connection, says, rewritten } = heldCore("held-up");
  const { shown, unmount } = await mounted(connection);
  try {
    // This machine's host rewrites its document while the first look still waits for box.
    await says(undefined, 0, "1.0.0");
    await rewritten();
    await says(undefined, 1, "2.0.0");
    await says("box", 0, "1.0.0");
    expect(shown()).toBe("2.0.0 1.0.0");
  } finally {
    await unmount();
  }
});

test("a machine that does not answer holds up no other machine's document", async () => {
  const { connection, says } = heldCore("silent-box");
  const { shown, unmount } = await mounted(connection);
  try {
    await says(undefined, 0, "1.0.0");
    expect(shown()).toBe("1.0.0 -");
  } finally {
    await unmount();
  }
});

test("a host's own older document does not replace its newer one when it is answered last", async () => {
  const { connection, says, rewritten } = heldCore("out-of-order");
  const { shown, unmount } = await mounted(connection);
  try {
    await rewritten();
    await says(undefined, 1, "2.0.0");
    await says(undefined, 0, "1.0.0");
    expect(shown()).toBe("2.0.0 -");
  } finally {
    await unmount();
  }
});

test("every machine's answer shows where storage keeps nothing", async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: refuse, setItem: refuse },
  });
  const { connection, says } = heldCore("no-storage");
  const { shown, unmount } = await mounted(connection);
  try {
    await says(undefined, 0, "1.0.0");
    await says("box", 0, "1.0.0");
    expect(shown()).toBe("1.0.0 1.0.0");
  } finally {
    await unmount();
    if (storage !== undefined) Object.defineProperty(globalThis, "localStorage", storage);
  }
});
