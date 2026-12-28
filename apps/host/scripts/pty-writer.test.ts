import { expect, test } from "bun:test";
import { emit } from "./pty-writer.ts";

test("the PTY baseline emits nothing and the writer keeps the last partial block", () => {
  const bytes = Uint8Array.of(1, 2, 3, 4, 5);
  const parts: number[][] = [];
  const collect = (part: Uint8Array) => {
    parts.push([...part]);
    return part.length;
  };
  emit(bytes, 0, collect);
  expect(parts).toEqual([]);
  emit(bytes, 2, collect);
  expect(parts).toEqual([[1, 2], [3, 4], [5]]);
});

test("short writes neither drop nor duplicate bytes, and no progress fails the probe", () => {
  const bytes = Uint8Array.of(1, 2, 3, 4, 5);
  const output: number[] = [];
  emit(bytes, 4, (part) => {
    const sent = part.subarray(0, 2);
    output.push(...sent);
    return sent.length;
  });
  expect(output).toEqual([...bytes]);
  expect(() => emit(bytes, 4, () => 0)).toThrow("Invalid stdout write count");
});
