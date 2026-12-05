import { expect, test } from "bun:test";
import { isHostFull } from "./host-full.ts";
import { RelayCloseError } from "./link.ts";

test("a 4429 is a full host only with a reason the host or the relay's cap check gives, also as a cause (#3488)", () => {
  const wrapped = (error: Error) => new Error("link closed during the handshake", { cause: error });
  expect(isHostFull(new RelayCloseError(4429, "closed by host"))).toBe(true);
  expect(isHostFull(wrapped(new RelayCloseError(4429, "too many sessions for this host")))).toBe(true);
  expect(isHostFull(new RelayCloseError(4429, "too many pending sessions"))).toBe(true);
  expect(isHostFull(new RelayCloseError(4429, "rate limited"))).toBe(false);
  expect(isHostFull(new RelayCloseError(4429, ""))).toBe(false);
  expect(isHostFull(new RelayCloseError(4404, "closed by host"))).toBe(false);
  expect(isHostFull(new Error("no code"))).toBe(false);
});
