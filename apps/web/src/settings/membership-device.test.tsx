import { expect, test } from "bun:test";
import type { MemberEntry } from "../connection/mesh-connections.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { MeshDevice } from "./mesh-device.tsx";

type OpenState = Extract<MemberEntry["state"], { readonly phase: "open" }>;

const openMember = (hostId: string, resuming: boolean): MemberEntry => ({
  target: { hostId, hostName: hostId, hostKey: "", directUrl: "" },
  state: { phase: "open", connection: {} as OpenState["connection"], path: "relay", resuming },
});

const offline: MemberEntry = {
  target: { hostId: "c", hostName: "c", hostKey: "", directUrl: "" },
  state: { phase: "failed", error: new Error("offline"), retryInMs: 1_000, retryAt: 0, stale: null },
};

const render = (resuming: boolean) =>
  renderToStaticMarkup(
    <MeshDevice
      name="Tablet"
      mesh="Lab"
      fingerprint="ABCD"
      installed={false}
      entries={[openMember("a", false), openMember("b", resuming), offline]}
      onLeave={() => {}}
    />,
  );

test("a machine whose session is being carried on is not counted as online (#2424)", () => {
  expect(render(true)).toContain("Member of Lab · 1 machine online");
  expect(render(false)).toContain("Member of Lab · 2 machines online");
});
