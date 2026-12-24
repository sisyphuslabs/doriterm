import { expect, test } from "bun:test";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { localCore } from "./support/local-core.ts";

const SDK = join(import.meta.dir, "..", "sdk.ts");
const LOADED = `Object.keys(require.cache).filter((path) => path.includes("/src/bunshin/")).length > 0`;

/** What a fresh process prints: this one has loaded everything already. */
const printed = async (script: string): Promise<string> => {
  const child = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "inherit" });
  return (await child.stdout.text()).trim();
};

test("connecting and closing load nothing of dt.bunshin; reading it does", async () => {
  const said = await printed(`
    const { connect } = await import(${JSON.stringify(SDK)});
    const dt = connect();
    await dt.close();
    const before = ${LOADED};
    dt.bunshin;
    console.log(before, ${LOADED});
  `);
  expect(said).toBe("false true");
});

test("dt.bunshin is one client, and one first read after close() is closed as well", async () => {
  const dt = connect({ rpc: localCore().rpc });
  expect(dt.bunshin).toBe(dt.bunshin);
  const late = connect({ rpc: localCore().rpc });
  await late.close();
  const events = late.bunshin.events({ topics: ["device"] })[Symbol.asyncIterator]();
  expect(await events.next()).toEqual({ done: true, value: undefined });
  await dt.close();
});
