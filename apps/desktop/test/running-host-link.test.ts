import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ControlListener, controlSocketPath, listenControl } from "../../host/src/control.ts";
import { requestRunningHost } from "../src/main/running-host.ts";

/** Asked through on Windows alone. */
const NEVER = { file: "never-started", args: [] };
const dirs = [0, 1].map(() => mkdtempSync(join(tmpdir(), "dh-link-")));
let listener: ControlListener | undefined;

afterEach(() => {
  listener?.stop();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test.skipIf(process.platform === "win32")("the app asks no host through a link in host.sock's place", async () => {
  const [dir = "", elsewhere = ""] = dirs;
  const handled: string[] = [];
  listener = listenControl(elsewhere, (request) => {
    handled.push(request.op);
    return Promise.resolve({ state: "none" });
  });
  symlinkSync(controlSocketPath(elsewhere), controlSocketPath(dir));
  expect(await requestRunningHost(dir, { op: "pair-offer" }, NEVER)).toMatchObject({ kind: "unavailable" });
  expect(handled).toEqual([]);
  expect(await requestRunningHost(elsewhere, { op: "pair-offer" }, NEVER)).toMatchObject({ kind: "ok" });
  // A state dir that is a link is followed, until what it leads to is open to others.
  const link = join(dir, "state");
  symlinkSync(elsewhere, link);
  expect(await requestRunningHost(link, { op: "pair-offer" }, NEVER)).toMatchObject({ kind: "ok" });
  chmodSync(elsewhere, 0o755);
  expect(await requestRunningHost(link, { op: "pair-offer" }, NEVER)).toMatchObject({ kind: "unavailable" });
  expect(handled).toEqual(["pair-offer", "pair-offer"]);
});

test.skipIf(process.platform === "win32")(
  "the app sends its request only while the socket it judged stands",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "dh-link-"));
    dirs.push(dir);
    const handled: string[] = [];
    const listen = () =>
      listenControl(dir, (request) => {
        handled.push(request.op);
        return Promise.resolve({ state: "none" });
      });
    const first = listen();
    const asked = requestRunningHost(dir, { op: "pair-offer" }, NEVER);
    listener = listen();
    expect(await asked).toMatchObject({ kind: "unavailable" });
    expect(handled).toEqual([]);
    first.stop();
    listener = listen();
    expect(await requestRunningHost(dir, { op: "pair-offer" }, NEVER)).toMatchObject({ kind: "ok" });
  },
);
