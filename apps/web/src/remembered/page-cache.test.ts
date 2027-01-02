import { afterEach, expect, test } from "bun:test";
import { targetOf } from "./page-cache.ts";

afterEach(() => void Reflect.deleteProperty(globalThis, "doriface"));

const at = (port: number, hostId = "") => targetOf({ hostId, loopbackUrl: `ws://127.0.0.1:${port}/v1/hc` });

test("the desktop app's own host is one target over starts, which change its port; a machine is its id", () => {
  expect(at(1)).not.toBe(at(2));
  Reflect.set(globalThis, "doriface", { startLocalHost: () => undefined });
  expect(at(1)).toBe(at(2));
  expect(at(1, "host-a")).toBe("host-a");
});
