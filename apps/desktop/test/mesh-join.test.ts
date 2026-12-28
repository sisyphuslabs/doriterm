import { afterEach, describe, expect, test } from "bun:test";
import { base64urlEncode, buildPairingDeepLink, buildPairingUrl, hostIdOf } from "@doriface/crypto";
import { machineInvite, meshJoinHandler, requestMeshJoin } from "../src/main/mesh-join.ts";
import { isMeshJoinAnswer, type MeshJoinAnswer, MeshJoinChannel } from "../src/shared/mesh-join.ts";

const ORIGIN = "app://doriface";
const app = { senderFrame: { url: `${ORIGIN}/` }, sender: { id: 7 } };
const foreign = { senderFrame: { url: "https://evil.example/" }, sender: { id: 7 } };

const signPub = new Uint8Array(32).map((_, index) => (index * 37 + 11) % 256);
const target = {
  hostId: hostIdOf(signPub),
  noiseStaticPub: new Uint8Array(32).map((_, index) => (index * 53 + 7) % 256),
  signPub,
  linkSecret: new Uint8Array(32).fill(7),
  relayUrl: "wss://relay.invalid",
};
const MACHINE = buildPairingDeepLink({ ...target, mesh: true });
const DEVICE = buildPairingDeepLink(target);

function rig(gesture = true) {
  const joins: { link: string; name: string | undefined }[] = [];
  const handler = meshJoinHandler({
    origin: ORIGIN,
    takeGesture: () => gesture,
    join: async (link, name) => {
      joins.push({ link, name });
      return { joined: { meshId: "mesh-1", hostId: "self" } };
    },
  });
  return { handler, joins };
}

describe("Join this computer (#3416)", () => {
  test("a machine invite, after the person's click, joins this computer's host", async () => {
    const { handler, joins } = rig();
    expect(await handler(app, MACHINE, "win-laptop")).toEqual({ joined: { meshId: "mesh-1", hostId: "self" } });
    expect(joins).toEqual([{ link: MACHINE, name: "win-laptop" }]);
  });

  test("the web form of a machine invite is rebuilt as its deep link; text around a link is the page's to strip", () => {
    expect(machineInvite(`curl -fsSL https://get.doriterm.com | DORIFACE_JOIN='${MACHINE}' sh`)).toBeUndefined();
    expect(machineInvite(buildPairingUrl({ ...target, mesh: true, webOrigin: "https://app.doriterm.com" }))).toBe(
      MACHINE,
    );
  });

  test("a device invite, junk, or a name that is not text is refused before the host is asked", async () => {
    const { handler, joins } = rig();
    const answers = await Promise.all([
      handler(app, DEVICE, undefined),
      handler(app, "doriface://pair#nope", undefined),
      handler(app, 42, undefined),
      handler(app, MACHINE, 42),
    ]);
    const invalid: MeshJoinAnswer = { refused: "invalid" };
    expect(answers).toEqual([invalid, invalid, invalid, invalid]);
    expect(joins).toEqual([]);
  });

  const from = { hostId: target.hostId, hostKey: base64urlEncode(target.noiseStaticPub) };

  test("an invite of the computer the page is connected to joins", async () => {
    const { handler, joins } = rig();
    expect(await handler(app, MACHINE, undefined, from)).toMatchObject({ joined: { meshId: "mesh-1" } });
    expect(joins).toHaveLength(1);
  });

  test("another computer's invite is refused before the host is asked, also with only its id or its key changed", async () => {
    const { handler, joins } = rig();
    const otherSign = new Uint8Array(32).fill(9);
    const otherNoise = new Uint8Array(32).fill(5);
    const others = [
      { ...target, signPub: otherSign, hostId: hostIdOf(otherSign), noiseStaticPub: otherNoise },
      { ...target, noiseStaticPub: otherNoise },
      { ...target, signPub: otherSign, hostId: hostIdOf(otherSign) },
    ].map((other) => handler(app, buildPairingDeepLink({ ...other, mesh: true }), undefined, from));
    const unnamed = [null, {}, "h", { hostId: target.hostId }, { ...from, hostKey: "" }].map((named) =>
      handler(app, MACHINE, undefined, named),
    );
    for (const answer of await Promise.all([...others, ...unnamed])) expect(answer).toEqual({ refused: "other-host" });
    expect(joins).toEqual([]);
  });

  test("without the person's own click or key nothing joins", async () => {
    const { handler, joins } = rig(false);
    expect(await handler(app, MACHINE, undefined)).toEqual({ refused: "gesture" });
    expect(joins).toEqual([]);
  });

  test("another page's frame is refused outright", async () => {
    const { handler, joins } = rig();
    await expect(handler(foreign, MACHINE, undefined)).rejects.toThrow("refused IPC");
    expect(joins).toEqual([]);
  });
});

test("the digits go to the page that asked to join, and to no other", async () => {
  const sent: unknown[] = [];
  const handler = meshJoinHandler({
    origin: ORIGIN,
    takeGesture: () => true,
    join: async (_link, _name, show) => {
      show("123 456");
      return { joined: { meshId: "mesh-1", hostId: "self" } };
    },
  });
  await handler({ ...app, sender: { id: 7, send: (...said: unknown[]) => void sent.push(said) } }, MACHINE, undefined);
  expect(sent).toEqual([[MeshJoinChannel.digits, "123 456"]]);
});

describe("requestMeshJoin", () => {
  const servers: ReturnType<typeof Bun.serve>[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) void server.stop(true);
  });
  const serve = (answer: (request: Request) => Response | Promise<Response>) => {
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: answer });
    servers.push(server);
    return { url: `ws://127.0.0.1:${server.port}/v1/hc`, token: "t0k" };
  };

  test("posts the link with the per-launch token to /v1/mesh/join and reads the joined mesh", async () => {
    const seen: { path: string; auth: string | null; body: unknown }[] = [];
    const endpoint = serve(async (request) => {
      seen.push({
        path: new URL(request.url).pathname,
        auth: request.headers.get("authorization"),
        body: await request.json(),
      });
      return Response.json({ meshId: "mesh-1", hostId: "self", withdrewOffer: false });
    });
    expect(await requestMeshJoin(endpoint, MACHINE, "win-laptop")).toEqual({
      joined: { meshId: "mesh-1", hostId: "self" },
    });
    expect(seen).toEqual([{ path: "/v1/mesh/join", auth: "Bearer t0k", body: { link: MACHINE, name: "win-laptop" } }]);
  });

  test("the digits the host's join waits with are shown once, and an app that shows none asks for none", async () => {
    const typed = Promise.withResolvers<void>();
    const asked: unknown[] = [];
    const endpoint = serve(async (request) => {
      if (request.method === "GET") return Response.json({ digits: "123 456" });
      asked.push(await request.json());
      await typed.promise;
      return Response.json({ meshId: "mesh-1", hostId: "self" });
    });
    const shown: string[] = [];
    const answer = requestMeshJoin(endpoint, MACHINE, undefined, undefined, (digits) => {
      shown.push(digits);
      typed.resolve();
    });
    expect(await answer).toEqual({ joined: { meshId: "mesh-1", hostId: "self" } });
    await requestMeshJoin(endpoint, MACHINE, undefined);
    expect([shown, asked]).toEqual([["123 456"], [{ link: MACHINE, digits: true }, { link: MACHINE }]]);
  });

  test("an already-member answer carries its already flag and leave command, which an older host omits", async () => {
    const leave = "doriface-host mesh leave --state-dir '/x'";
    const current = serve(() =>
      Response.json({ meshId: "mesh-1", hostId: "self", withdrewOffer: false, already: true, leave }),
    );
    const answer = await requestMeshJoin(current, MACHINE, undefined);
    expect(answer).toEqual({ joined: { meshId: "mesh-1", hostId: "self" }, already: true, leave });
    expect(isMeshJoinAnswer(answer)).toBe(true);
    const older = serve(() => Response.json({ meshId: "mesh-1", hostId: "self", withdrewOffer: false, already: true }));
    expect(await requestMeshJoin(older, MACHINE, undefined)).toEqual({
      joined: { meshId: "mesh-1", hostId: "self" },
      already: true,
    });
    expect(isMeshJoinAnswer({ joined: { meshId: "mesh-1", hostId: "self" }, already: "yes" })).toBe(false);
    expect(isMeshJoinAnswer({ joined: { meshId: "mesh-1", hostId: "self" }, already: true, leave: 1 })).toBe(false);
  });

  test("a refusal's leave command comes through as data, checked as a string at the boundary", async () => {
    const leave = "doriface-host mesh leave --state-dir '/x'";
    const reason = "this host is in mesh m1 already: run mesh leave first";
    const refused = serve(() => Response.json({ error: reason, leave }, { status: 409 }));
    const answer = await requestMeshJoin(refused, MACHINE, undefined);
    expect(answer).toEqual({ refused: "failed", reason, leave });
    expect(isMeshJoinAnswer(answer)).toBe(true);
    const older = serve(() => Response.json({ error: reason }, { status: 409 }));
    expect(await requestMeshJoin(older, MACHINE, undefined)).toEqual({ refused: "failed", reason });
    const wrong = serve(() => Response.json({ error: reason, leave: 7 }, { status: 409 }));
    expect(await requestMeshJoin(wrong, MACHINE, undefined)).toEqual({ refused: "failed", reason });
    expect(isMeshJoinAnswer({ refused: "failed", reason, leave })).toBe(true);
    expect(isMeshJoinAnswer({ refused: "failed", reason, leave: 7 })).toBe(false);
  });

  test("the host's refusal, an older host and an unreachable one each come back as a reason", async () => {
    const refused = serve(() => Response.json({ error: "this invite was used" }, { status: 409 }));
    expect(await requestMeshJoin(refused, MACHINE, undefined)).toEqual({
      refused: "failed",
      reason: "this invite was used",
    });
    const old = serve(() => new Response("not found", { status: 404 }));
    expect(await requestMeshJoin(old, MACHINE, undefined)).toEqual({
      refused: "failed",
      reason: "This computer's host is too old to join a mesh.",
    });
    const gone = await requestMeshJoin({ url: "ws://127.0.0.1:1/v1/hc", token: "t0k" }, MACHINE, undefined, 2_000);
    expect("refused" in gone && gone.refused).toBe("failed");
  });
});
