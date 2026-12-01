import type { HcConnection } from "@doriface/client";
import { FILE_REFUSALS, fileBytesArgv, parseFileBytes } from "@doriface/protocol";
import { formatSize } from "./viewer-kind.ts";

/** The most a viewer reads: hc keeps 8 MB of a program's output, and a preview never needs more (design, screen 5). */
export const VIEW_LIMIT = 8 * 1024 * 1024 - 4096;

export const tooLargeMessage = (name: string, size: number): string =>
  `${name} is ${formatSize(size)}, larger than the ${formatSize(VIEW_LIMIT + 4096)} preview limit.`;

export type FileRead =
  | { readonly kind: "read"; readonly size: number; readonly data: Uint8Array }
  | { readonly kind: "too-large"; readonly size: number }
  | { readonly kind: "refused"; readonly reason: string };

const decode = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));

/** Whether an absolute (or `~/`) path is a regular file on its machine (`on`; this core when null): a stat, no bytes. */
export async function isFile(connection: HcConnection, path: string, on: string | null): Promise<boolean> {
  const reply = await connection.call("machine.exec", {
    argv: [...fileBytesArgv(path, 0, 0)],
    ...(on === null ? {} : { on }),
    timeout: 10,
  });
  return reply.code === 0;
}

/** A file's bytes on its machine (`on`; this core when null), or why it was not read. */
export async function readFile(connection: HcConnection, path: string, on: string | null): Promise<FileRead> {
  const reply = await connection.call("machine.exec", {
    argv: [...fileBytesArgv(path, 0, VIEW_LIMIT + 1)],
    ...(on === null ? {} : { on }),
    timeout: 60,
  });
  const code = reply.code ?? null;
  if (code !== 0) {
    const said = new TextDecoder().decode(decode(reply.stderr)).trim();
    return {
      kind: "refused",
      reason: (code === null ? undefined : FILE_REFUSALS[code]) ?? (said || `exit ${code ?? "by signal"}`),
    };
  }
  const { size, data } = parseFileBytes(decode(reply.stdout));
  return data.length > VIEW_LIMIT || size > VIEW_LIMIT ? { kind: "too-large", size } : { kind: "read", size, data };
}
