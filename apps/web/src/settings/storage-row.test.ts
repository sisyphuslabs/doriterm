import { expect, test } from "bun:test";
import { storageVerdict } from "./storage-row.tsx";

test.each([
  { keeping: "kept", container: "tab", ios: true, verdict: "safari-tab" },
  { keeping: null, container: "tab", ios: true, verdict: "safari-tab" },
  { keeping: "kept", container: "app", ios: true, verdict: "kept" },
  { keeping: "best-effort", container: "app", ios: true, verdict: "best-effort" },
  { keeping: "kept", container: "tab", ios: false, verdict: "kept" },
  { keeping: "unsupported", container: "tab", ios: false, verdict: null },
  { keeping: null, container: "app", ios: false, verdict: null },
] as const)("keeping=$keeping in a $container (iOS $ios) reads $verdict", ({ keeping, container, ios, verdict }) => {
  expect(storageVerdict(keeping, container, ios)).toBe(verdict);
});
