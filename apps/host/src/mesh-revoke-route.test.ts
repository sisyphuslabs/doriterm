import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import type { RevokeReply } from "./mesh/command-replies.ts";
import { type MeshRevokeRoute, mountOwnerRoutes, revokeAskOf } from "./owner-routes.ts";

const TOKEN = "mesh-revoke-route-token-0123456789ab";
const LAPTOP = { hostId: "h-laptop", name: "laptop" };

const reply = (written: boolean): RevokeReply => ({
  written,
  target: LAPTOP,
  subjects: [LAPTOP],
  clients: [],
  reason: "revoke",
  lines: [],
  needsYes: false,
});

function routes(answer: (member: string, named?: readonly string[]) => Promise<RevokeReply | null>) {
  const asked: unknown[] = [];
  const meshRevoke: MeshRevokeRoute = {
    preview: (member) => {
      asked.push({ preview: member });
      return answer(member);
    },
    revoke: (member, named) => {
      asked.push({ revoke: member, expect: named });
      return answer(member, named);
    },
  };
  const app = new Hono();
  mountOwnerRoutes(app, { log: () => {}, token: TOKEN, meshRevoke });
  const post = (body: unknown, auth: string | null = `Bearer ${TOKEN}`) =>
    app.request("/v1/mesh/revoke", {
      method: "POST",
      headers: { "content-type": "application/json", ...(auth === null ? {} : { authorization: auth }) },
      body: JSON.stringify(body),
    });
  return { post, asked };
}

describe("Disconnect on the loopback gateway is the host's signed mesh revoke (#3439)", () => {
  test("a request without the host's token is refused before the mesh is asked", async () => {
    const { post, asked } = routes(async () => reply(false));
    expect((await post({ member: "laptop" }, null)).status).toBe(401);
    expect((await post({ member: "laptop" }, "Bearer wrong-token-wrong-token-xxxx")).status).toBe(401);
    expect(asked).toEqual([]);
  });

  test("a member alone is a preview; with expect it writes the plan the preview named", async () => {
    const { post, asked } = routes(async (_member, named) => reply(named !== undefined));
    expect(await (await post({ member: "laptop" })).json()).toMatchObject({ written: false, subjects: [LAPTOP] });
    expect(await (await post({ member: "laptop", expect: ["h-laptop"] })).json()).toMatchObject({ written: true });
    expect(asked).toEqual([{ preview: "laptop" }, { revoke: "laptop", expect: ["h-laptop"] }]);
  });

  test("the host's refusal and a host in no mesh come back as a 409 with words to show", async () => {
    const refused = routes(async () => {
      throw new Error("the mesh changed since the preview: this revoke would now name laptop, tablet; run it again");
    });
    const changed = await refused.post({ member: "laptop", expect: ["h-laptop"] });
    expect(changed.status).toBe(409);
    expect(await changed.json()).toEqual({
      error: "the mesh changed since the preview: this revoke would now name laptop, tablet; run it again",
    });
    const none = await routes(async () => null).post({ member: "laptop" });
    expect(none.status).toBe(409);
    expect(await none.json()).toEqual({ error: "this host is in no mesh" });
  });
});

test("revokeAskOf takes a member name and, for a write, the hostIds its preview named", () => {
  expect(revokeAskOf({ member: "laptop" })).toEqual({ member: "laptop" });
  expect(revokeAskOf({ member: "laptop", expect: ["h1"] })).toEqual({ member: "laptop", expect: ["h1"] });
  expect(revokeAskOf(null)).toEqual({ error: "member must be a name" });
  expect(revokeAskOf({ member: "" })).toEqual({ error: "member must be a name" });
  expect(revokeAskOf({ member: "laptop", expect: "h1" })).toEqual({
    error: "expect must list the hostIds the preview named",
  });
  expect(revokeAskOf({ member: "laptop", expect: [7] })).toEqual({
    error: "expect must list the hostIds the preview named",
  });
});
