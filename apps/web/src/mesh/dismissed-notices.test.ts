import { expect, test } from "bun:test";
import { DismissedNotices } from "./dismissed-notices.ts";

const device = () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  return { notices: () => new DismissedNotices(storage) };
};
const JOINED = "admission-1";

test("a dismissal lasts on the device it was pressed on, and leaves the notice standing on another", () => {
  const [phone, laptop] = [device(), device()];
  phone.notices().dismiss(JOINED);
  expect(phone.notices().dismissed(JOINED)).toBe(true);
  expect(laptop.notices().dismissed(JOINED)).toBe(false);
});

const refused = (): never => {
  throw new Error("refused");
};

test("storage that is refused or holds something else dismisses for this page alone, and never throws", () => {
  const store = new DismissedNotices({ getItem: () => '{"not":"a list"}', setItem: refused, removeItem: refused });
  expect(store.dismissed("a")).toBe(false);
  store.dismiss("a");
  expect(store.dismissed("a")).toBe(true);
});
