import { expect, test } from "bun:test";
import { type DesktopUpdateNotice, onDesktopUpdateNotice } from "./update-setting.ts";

test("a refused notice reaches the page only with its version and reason as text", () => {
  const heard: DesktopUpdateNotice[] = [];
  const listeners: ((notice: unknown) => void)[] = [];
  const doriface = {
    onUpdateNotice: (listener: (notice: unknown) => void) => {
      listeners.push(listener);
      return () => undefined;
    },
  };
  onDesktopUpdateNotice((notice) => heard.push(notice), { doriface });
  const refused = { kind: "refused", version: "0.2.0", message: "permission denied" } as const;
  for (const notice of [{ ...refused, message: 5 }, { ...refused, version: null }, { kind: "refused" }, refused])
    for (const send of listeners) send(notice);
  const quit = { kind: "not-installed", version: "0.2.0", asked: true } as const;
  for (const why of ["Windows said no", 5]) for (const send of listeners) send({ ...quit, why });
  expect(heard).toEqual([refused, { ...quit, why: "Windows said no" }, quit]);
});
