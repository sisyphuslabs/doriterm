import { expect, type Page, type WebSocket } from "@playwright/test";
import { OFFLINE_GRACE_MS } from "../src/roster/machine-grace.ts";
import { MACHINE_NAME } from "./machine.ts";
import { machineStateOf, STATE_BOUND_MS } from "./machine-switch.ts";

/**
 * For tests of the offline UI, after switching the line off. Wait for hc to observe
 * the actual disconnect before advancing just the page past its grace period.
 * The blip tests measure the duration itself and stay on real time.
 */
export async function elapseOfflineGrace(page: Page, name = MACHINE_NAME): Promise<void> {
  await expect.poll(() => machineStateOf(name), { timeout: STATE_BOUND_MS }).toBe("unreachable");
  // The jump is longer than the 45 s after which a page takes its own silent connection for dead: it drops that one and
  // dials again, every time. What a test presses before the new one is up is refused (#5711).
  // Every new connection is watched: when the first one breaks, the page dials another.
  const sockets: string[] = [];
  let isBack = false;
  const watch = (socket: WebSocket): void => {
    const at = sockets.push("opened") - 1;
    socket.on("framesent", ({ payload }) => {
      if (!payload.toString("latin1").includes('"method":"terminal.list"')) return;
      isBack = true;
      sockets[at] = "asked for the terminals";
    });
    socket.on("close", () => void (sockets[at] += ", closed"));
  };
  page.on("websocket", watch);
  await page.clock.fastForward(OFFLINE_GRACE_MS);
  await expect
    .poll(() => (isBack ? "connected" : `new connections: ${sockets.join("; ") || "none"}`), {
      message: "the page is connected again",
      timeout: STATE_BOUND_MS,
    })
    .toBe("connected");
  page.off("websocket", watch);
}
