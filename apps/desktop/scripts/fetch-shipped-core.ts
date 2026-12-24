#!/usr/bin/env bun
/** Puts the pinned herdr-core for Windows on ARM where electron-builder.json packs it into the ARM64 installer (#4744). */
import { join } from "node:path";
import { SHIPPED_CORE } from "../src/main/shipped-core.ts";

const response = await fetch(SHIPPED_CORE.url, { signal: AbortSignal.timeout(120_000) });
if (!response.ok) throw new Error(`${SHIPPED_CORE.url}: HTTP ${response.status}`);
const bytes = new Uint8Array(await response.arrayBuffer());
const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
if (sha256 !== SHIPPED_CORE.sha256)
  throw new Error(`${SHIPPED_CORE.file} is ${sha256}, not the pinned ${SHIPPED_CORE.sha256}`);
await Bun.write(join(import.meta.dir, "..", "dist", "core", "arm64", SHIPPED_CORE.file), bytes);
console.log(`${SHIPPED_CORE.file}: herdr-core ${SHIPPED_CORE.version}, ${bytes.byteLength} bytes`);
