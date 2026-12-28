import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeviceStore } from "../state/devices.ts";
import { passFor, type UnaskedPass, type UnaskedWay } from "../state/first-device.ts";

/** The pass a host gives while nothing is connected to it, for a test whose offers ask nobody. */
export function passOf(way: UnaskedWay, stateDir = mkdtempSync(join(tmpdir(), "dh-pass-"))): UnaskedPass {
  const pass = passFor(way, new DeviceStore(stateDir), undefined);
  if (pass === undefined) throw new Error("something is connected to this host already");
  return pass;
}
