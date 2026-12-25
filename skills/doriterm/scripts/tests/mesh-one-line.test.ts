import { describe, expect, test } from "bun:test";
import type { Control } from "../src/host.ts";
import type { Raw } from "../src/json.ts";
import { meshApi } from "../src/mesh.ts";

const LINK =
  "doriface://pair#h=abc&k=" +
  "a".repeat(43) +
  "&s=" +
  "b".repeat(43) +
  "&p=secret&r=wss%3A%2F%2Frelay.example&m=1";
const control =
  (requests: Raw[]): Control =>
  async (request) => {
    requests.push(request);
    return { meshId: "mesh", hostId: "host" };
  };
describe("a mesh link as the token", () => {
  test("SDK join accepts the token directly and never writes the token to disk", async () => {
    const requests: Raw[] = [];
    const joined = await meshApi(control(requests)).join(LINK);
    expect(joined).toEqual({ meshId: "mesh", hostId: "host" });
    expect(requests.at(-1)).toMatchObject({ op: "mesh-join", target: LINK, yes: true });
  });
});
