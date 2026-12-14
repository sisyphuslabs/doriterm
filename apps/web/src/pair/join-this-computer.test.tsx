import { describe, expect, test } from "bun:test";
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { renderToStaticMarkup } from "react-dom/server";
import { joinShown } from "../workspace/join-command-block.tsx";
import type { PairingOffer } from "./fragment.ts";
import { JoinThisComputer } from "./join-this-computer.tsx";

const OFFER: PairingOffer = {
  hostId: "hostid",
  noiseStaticPub: new Uint8Array(32).fill(1),
  signPub: new Uint8Array(32).fill(2),
  secret: { mode: "link", linkSecret: new Uint8Array(32).fill(7) },
  relayUrl: "wss://relay.invalid",
  fingerprint: "ABCD EF01",
  target: "mesh",
};

const render = (offer: PairingOffer): string => {
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return renderToStaticMarkup(
    <RouterContextProvider router={router}>
      <JoinThisComputer offer={offer} join={async () => ({ joined: { meshId: "m" } })} />
    </RouterContextProvider>,
  );
};

describe("Join this computer (#3416)", () => {
  test("names the inviting host and its key before the person joins", () => {
    const html = render(OFFER);
    expect(html).toContain("Add this computer to the mesh");
    expect(html).toContain("hostid");
    expect(html).toContain("ABCD EF01");
    expect(html).toContain("Join this computer");
  });

  test("a typed code carries no link secret, so it offers no machine join", () => {
    expect(render({ ...OFFER, secret: { mode: "code", code: "ABCDEFGH" } })).toBe("");
  });
});

describe("the Computer tab's system choice", () => {
  const offer = {
    command: "curl -fsSL https://get.doriterm.com | DORIFACE_JOIN='l' sh",
    link: "doriface://pair#l&m=1",
  };

  test("macOS or Linux is handed the install line", () => {
    expect(joinShown("unix", offer)).toMatchObject({ label: "Join command", text: offer.command });
  });

  test("Windows is handed the invite its Doriterm app opens, never the sh line", () => {
    const shown = joinShown("windows", offer);
    expect(shown).toMatchObject({ label: "Join invite", text: offer.link });
    expect(shown.where).toContain("Join this computer");
  });
});
