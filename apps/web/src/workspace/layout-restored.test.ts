import { expect, test } from "bun:test";
import { layoutsRestored, LAYOUT_LOADING, unreadLayouts, unreadOf } from "./use-layout-docs.ts";

const FAILED = "doc.get did not answer in time";

test("a layout whose first read failed is not a restored, empty screen: the person is told why instead (#2443)", () => {
  const unread = unreadOf({ phase: "unavailable", reason: FAILED }, undefined);
  const failedFirstRead = { machine: null, loaded: false, readOnly: null, unread };

  expect(unread).toBe(FAILED);
  expect(layoutsRestored(true, [failedFirstRead])).toBe(false);
  expect(unreadLayouts([failedFirstRead], "studio")).toEqual([{ machine: "studio", reason: FAILED }]);
});

test("a failed re-read of a layout already read keeps that screen, and a machine not connected is not waited for", () => {
  const unread = unreadOf({ phase: "unavailable", reason: FAILED }, { spaces: [] });
  const keptAfterFailedReread = { machine: null, loaded: true, readOnly: null, unread };
  const notConnected = {
    machine: "bee",
    loaded: false,
    readOnly: "bee is offline",
    unread: unreadOf(undefined, undefined),
  };

  expect(unread).toBeUndefined();
  expect(layoutsRestored(true, [keptAfterFailedReread, notConnected])).toBe(true);
  expect(unreadLayouts([keptAfterFailedReread, notConnected], "studio")).toEqual([]);
});

test("an added machine whose first read failed is named by its own name while this core's is read (#2446)", () => {
  const coreRead = { machine: null, loaded: true, readOnly: null, unread: undefined };
  const boxUnread = { machine: "build-box", loaded: false, readOnly: null, unread: FAILED };

  expect(unreadLayouts([coreRead, boxUnread], "studio")).toEqual([{ machine: "build-box", reason: FAILED }]);
  expect(unreadLayouts([{ ...coreRead, unread: FAILED }, boxUnread], "studio")).toEqual([
    { machine: "studio", reason: FAILED },
    { machine: "build-box", reason: FAILED },
  ]);
});

test("a read that lands clears the reason, and a layout still loading is not restored", () => {
  expect(unreadOf({ phase: "ready", doc: null, version: 1 }, undefined)).toBeUndefined();
  expect(layoutsRestored(true, [{ loaded: false, readOnly: LAYOUT_LOADING }])).toBe(false);
});
