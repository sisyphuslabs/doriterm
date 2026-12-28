import { expect, test } from "bun:test";
import { UPDATE_TOAST_ID, updateToast } from "./update-toast.ts";

test("ready and restarting share one toast, offer Restart now, and the countdown dismisses with its own length", () => {
  const ready = updateToast({ kind: "ready", version: "0.2.0", automatic: true });
  const restarting = updateToast({ kind: "restarting", version: "0.2.0", seconds: 60 });
  expect([ready?.id, ready?.restart, restarting?.id, restarting?.restart]).toEqual([
    UPDATE_TOAST_ID,
    true,
    UPDATE_TOAST_ID,
    true,
  ]);
  expect(restarting?.timeout).toBe(60_000);
});

test("a refused install replaces the update toast and gives the system's reason", () => {
  const refused = updateToast({ kind: "refused", version: "0.2.0", message: "EACCES: permission denied" });
  expect([refused?.id, refused?.type, refused?.restart]).toEqual([UPDATE_TOAST_ID, "warning", false]);
  expect(refused?.description).toStartWith("EACCES: permission denied. Doriterm keeps running");
  const sentence = updateToast({ kind: "refused", version: "0.2.0", message: "The disk is full. " });
  expect(sentence?.description).toStartWith("The disk is full. Doriterm keeps running");
});

test("someone back during the countdown closes the update toast", () => {
  expect(updateToast({ kind: "postponed", version: "0.2.0" })).toBeNull();
});

test("the outcome of an automatic install is a toast of its own with nothing to restart", () => {
  const installed = updateToast({ kind: "installed", version: "0.2.0" });
  const failed = updateToast({ kind: "not-installed", version: "0.2.0", asked: false });
  expect([installed?.type, installed?.id, installed?.restart]).toEqual(["success", undefined, false]);
  expect([failed?.type, failed?.id, failed?.restart]).toEqual(["warning", undefined, false]);
});

test("a Restart to update that did not install says what to do next, not that the app tried on its own (#5099)", () => {
  const toast = updateToast({ kind: "not-installed", version: "0.2.0", asked: true });
  expect([toast?.type, toast?.id, toast?.restart]).toEqual(["warning", undefined, false]);
  expect(toast?.title).toBe("Doriterm 0.2.0 was not installed");
  expect(toast?.description).toContain("Restart to update again");
});

test("an update that could not start as the app quit names the reason at the next start (#5309)", () => {
  const toast = updateToast({ kind: "not-installed", version: "0.2.0", asked: true, why: "Windows said no" });
  expect(toast?.description).toStartWith("Windows said no. You still have");
});

test("an update that did not fit names the space it needs and the space there was, beside the update's own toast", () => {
  const toast = updateToast({ kind: "no-space", version: "0.2.0", needsMb: 778, freeMb: 500, drive: "C:" });
  expect([toast?.type, toast?.id, toast?.restart]).toEqual(["warning", undefined, false]);
  expect(toast?.description).toContain("needs 778 MB");
  expect(toast?.description).toContain("500 MB were free");
  const nowhere = updateToast({ kind: "no-space", version: "0.2.0", needsMb: 778, freeMb: 500, drive: null });
  expect(nowhere?.description).toContain("needs 778 MB of free space, and");
});
