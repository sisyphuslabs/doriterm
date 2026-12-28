import { dlopen, FFIType, ptr } from "bun:ffi";

const INFORMATION = 4;
const wide = (text: string): Buffer => Buffer.from(`${text}\0`, "utf16le");

const load = () =>
  dlopen("advapi32.dll", {
    RegisterEventSourceW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.u64 },
    ReportEventW: {
      args: [
        FFIType.u64,
        FFIType.u16,
        FFIType.u16,
        FFIType.u32,
        FFIType.ptr,
        FFIType.u16,
        FFIType.u32,
        FFIType.ptr,
        FFIType.ptr,
      ],
      returns: FFIType.i32,
    },
    DeregisterEventSource: { args: [FFIType.u64], returns: FFIType.i32 },
  }).symbols;
let symbols: ReturnType<typeof load> | undefined;

/** Adds one event with `text` to the Application log, under `source`, which need not be registered. */
export function reportEvent(source: string, text: string): void {
  const api = (symbols ??= load());
  const name = wide(source);
  const line = wide(text);
  const handle = api.RegisterEventSourceW(null, ptr(name));
  if (handle === 0n) throw new Error("the event log was not opened");
  try {
    const strings = new BigUint64Array([BigInt(ptr(line))]);
    if (api.ReportEventW(handle, INFORMATION, 0, 1, null, 1, 0, ptr(strings), null) === 0)
      throw new Error("the event was not written");
  } finally {
    api.DeregisterEventSource(handle);
  }
}
