import { expect, test } from "bun:test";
import { recordsHead } from "./head.ts";

const record = (body: string) => ({ body, sig: "s" });

test("two devices holding the same records in another order read the same head; one more record reads another", () => {
  const [one, two, three] = [record('{"n":1}'), record('{"n":2}'), record('{"n":3}')];
  const head = recordsHead([one, two]);
  expect(recordsHead([two, one])).toEqual(head);
  expect(head.count).toBe(2);
  expect(head.digest).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const grown = recordsHead([one, two, three]);
  expect(grown.count).toBe(3);
  expect(grown.digest).not.toBe(head.digest);
  expect(recordsHead([one, three]).digest).not.toBe(head.digest);
});
