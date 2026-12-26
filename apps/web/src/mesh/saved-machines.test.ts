import { expect, test } from "bun:test";
import { memoryStore } from "../storage/idb.ts";
import { DEFAULT_SLOT } from "./identity-slots.ts";
import { joinedStore, meshFixture } from "./mesh-fixture.test-support.ts";
import { savedMachineIds } from "./saved-machines.ts";

test("the machines of every saved mesh are known from storage alone; a browser in no mesh knows none", async () => {
  const storage = memoryStore();
  expect(await savedMachineIds(storage)).toEqual([]);
  const [home, work] = [meshFixture(["studio", "workshop"]), meshFixture(["office"])];
  await joinedStore(storage, home, DEFAULT_SLOT);
  await joinedStore(storage, work, "work");
  expect((await savedMachineIds(storage)).toSorted()).toEqual([...home.hostIds, ...work.hostIds].toSorted());
});
