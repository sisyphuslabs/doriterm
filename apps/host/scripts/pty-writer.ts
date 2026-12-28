// Run by the PTY probe inside the measured shell. Both the baseline and flood read the same file.
import { readFileSync, writeSync } from "node:fs";

export function emit(bytes: Uint8Array, size: number, write: (part: Uint8Array) => number): void {
  if (!Number.isSafeInteger(size) || size < 0) throw new Error("Invalid write size");
  if (size === 0) return;
  for (let offset = 0; offset < bytes.length;) {
    const part = bytes.subarray(offset, offset + size);
    const written = write(part);
    if (written <= 0 || written > part.length) throw new Error("Invalid stdout write count");
    offset += written;
  }
}

if (import.meta.main) {
  emit(readFileSync("payload.txt"), Number(process.argv[2]), (part) => writeSync(1, part));
}
