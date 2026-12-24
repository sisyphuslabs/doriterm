import { expect, test } from "bun:test";
import { join } from "node:path";
import { SHIPPED_CORE, shippedCore } from "../src/main/shipped-core.ts";

test("only the ARM64 Windows app installs the herdr-core it came with (#4744)", () => {
  expect(shippedCore("win32", "arm64", "res")).toEqual({
    path: join("res", "core", SHIPPED_CORE.file),
    version: SHIPPED_CORE.version,
    sha256: SHIPPED_CORE.sha256,
  });
  expect(shippedCore("win32", "x64", "res")).toBeUndefined();
  expect(shippedCore("darwin", "arm64", "res")).toBeUndefined();
  expect(shippedCore("linux", "arm64", "res")).toBeUndefined();
});
