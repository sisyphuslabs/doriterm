import { expect, test } from "bun:test";
import { RETRY_MS, serveMeshOffers } from "./offer-doc.ts";
import { FakeClock } from "./testing/fake-clock.ts";

test("an hc that cannot be started is logged and tried again, and does not end the host", async () => {
  const clock = new FakeClock();
  const logs: string[] = [];
  let starts = 0;
  const service = serveMeshOffers(
    { hc: "hc-not-installed" },
    (line) => logs.push(line),
    () => () => undefined,
    () => Promise.reject(new Error("no offer is asked for")),
    () => {
      starts += 1;
      throw new Error("spawn hc-not-installed ENOENT");
    },
    { wallNow: () => clock.now(), clock },
  );
  await service.ready;
  expect(logs).toEqual(["mesh offer: cannot follow this host's core: Error: spawn hc-not-installed ENOENT"]);
  await clock.advance(RETRY_MS);
  expect(starts).toBe(2);
  await service.stop();
  await clock.advance(RETRY_MS);
  expect(starts).toBe(2);
});
