import { expect, test } from "bun:test";
import { DismissedNotices, noticeId } from "./dismissed-notices.ts";

const device = () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  return { notices: () => new DismissedNotices(storage) };
};
const joined = { hostId: "ll24ek6y4pustmq275zjb7odpa", seenAt: "2026-12-25T03:00:00.000Z" };

test("a dismissal lasts on the device it was pressed on, and leaves the notice standing on another", () => {
  const [phone, laptop] = [device(), device()];
  phone.notices().dismiss(noticeId(joined));
  expect(phone.notices().dismissed(noticeId(joined))).toBe(true);
  expect(laptop.notices().dismissed(noticeId(joined))).toBe(false);
});

test("the same machine that joins again is a new notice", () => {
  const { notices } = device();
  const store = notices();
  store.dismiss(noticeId(joined));
  expect(store.dismissed(noticeId({ ...joined, seenAt: "2026-12-26T03:00:00.000Z" }))).toBe(false);
  store.dismiss(noticeId({ ...joined, id: "first" }));
  expect(store.dismissed(noticeId({ ...joined, id: "second" }))).toBe(false);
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
