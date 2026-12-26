import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { PairOfferRequest } from "../desktop/pair-bridge.ts";
import { McpConnectDialog } from "./mcp-connect-dialog.tsx";

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

test("Connect an MCP client asks for an assistant's offer, never a phone's", async () => {
  const asked: PairOfferRequest[] = [];
  const pair = (request: PairOfferRequest) => {
    asked.push(request);
    return Promise.resolve({ state: "unavailable", reason: "no host here" } as const);
  };
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  try {
    await act(async () => root.render(<McpConnectDialog open onClose={() => undefined} pair={pair} />));
    expect(asked).toEqual(["open-agent"]);
  } finally {
    await act(async () => root.unmount());
  }
});
