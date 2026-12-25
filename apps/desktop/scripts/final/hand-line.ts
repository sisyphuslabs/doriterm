/**
 * The line to a computer added by hand, on every system alike: `hc machine add --via` starts a small program that only
 * passes bytes to a port of this one, and this one passes them on to the other core's own `hc connect`. So the line can
 * be ended, stand still or die without a signal, which Windows does not have.
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import type { OwnCore } from "./own-terminal.ts";

const PASSES_ON = `import { connect } from "node:net";
const line = connect(Number(process.argv[2]), "127.0.0.1");
line.on("error", () => process.exit(1));
line.on("close", () => process.exit(0));
process.stdout.on("error", () => process.exit(0));
process.stdin.pipe(line);
line.pipe(process.stdout);
`;

interface Pair {
  readonly near: Socket;
  readonly end: () => void;
  /** What stands still, in order; undefined while the line passes. */
  kept: (() => void)[] | undefined;
  dead: boolean;
}

export interface HandLine {
  /** For `hc machine add --via`. */
  readonly via: string;
  readonly open: () => number;
  /** Ends the open lines, or lets them stand still, or die in silence; new ones are refused until `back`. */
  /** With `after`: only once so many bytes more have gone to the other core. */
  readonly away: (how: "ends" | "stands" | "dies", after?: number) => void;
  readonly back: () => void;
  readonly close: () => void;
}

export async function handLine(core: OwnCore, folder: string): Promise<HandLine> {
  const pairs = new Set<Pair>();
  let shut = false;
  let limit: { left: number; readonly how: "ends" | "stands" | "dies" } | undefined;
  const pass = (pair: Pair, write: () => void): void => {
    if (pair.dead) return;
    if (pair.kept === undefined) write();
    else pair.kept.push(write);
  };
  const go = (how: "ends" | "stands" | "dies"): void => {
    shut = true;
    for (const pair of pairs)
      if (how === "ends") pair.end();
      else if (how === "dies") pair.dead = true;
      else pair.kept = [];
  };
  const server = createServer((near) => {
    if (shut) return void near.destroy();
    const child = spawn(core.hc, ["connect", "--session", core.session], {
      env: core.env,
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
    });
    const pair: Pair = {
      near,
      kept: undefined,
      dead: false,
      end: () => {
        pairs.delete(pair);
        near.destroy();
        child.stdin.destroy();
        child.kill();
      },
    };
    pairs.add(pair);
    near.setNoDelay(true);
    near.on("data", (bytes: Buffer) => {
      if (limit === undefined) return pass(pair, () => child.stdin.write(bytes));
      const now = bytes.subarray(0, limit.left);
      const rest = bytes.subarray(limit.left);
      pass(pair, () => child.stdin.write(now));
      limit.left -= now.length;
      if (limit.left > 0) return;
      const { how } = limit;
      limit = undefined;
      go(how);
      if (rest.length > 0) pass(pair, () => child.stdin.write(rest));
    });
    child.stdout.on("data", (bytes: Buffer) => pass(pair, () => near.write(bytes)));
    const over = (): void => pass(pair, pair.end);
    for (const stream of [near, child.stdin, child.stdout]) stream.on("error", over);
    near.on("close", over);
    child.on("close", over);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the line by hand has no port");
  const program = join(folder, "passes-on.ts");
  writeFileSync(program, PASSES_ON);
  return {
    via: `"${process.execPath}" "${program}" ${address.port}`,
    open: () => pairs.size,
    away: (how, after = 0) => {
      if (pairs.size === 0) throw new Error("no line by hand to take away");
      if (after > 0) limit = { left: after, how };
      else go(how);
    },
    back: () => {
      shut = false;
      for (const pair of pairs) {
        const kept = pair.kept ?? [];
        pair.kept = undefined;
        for (const write of kept) write();
      }
    },
    close: () => {
      for (const pair of pairs) pair.end();
      server.close();
    },
  };
}
