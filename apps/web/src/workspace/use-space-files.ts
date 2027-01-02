import type { HcConnection } from "@doriface/client";
import { useMemo } from "react";
import { type FileListing, type FileRoot, listFilesLine, parseListing } from "./palette-files.ts";
import { useLatestRead } from "./use-latest-read.ts";

const READING: FileListing = { kind: "reading" };
const FAILED: FileListing = { kind: "failed" };
const NO_FOLDER: FileListing = { kind: "no folder" };
const NEEDS_CORE: FileListing = { kind: "needs core" };

/**
 * The active space's files, listed once each time the palette opens: run on the space's own machine through hc, so a
 * remote space lists its remote files.
 */
export function useSpaceFiles(connection: HcConnection, root: FileRoot | null): FileListing {
  const machine = root?.machine;
  const dir = root?.dir;
  const able = connection.hello.methods.includes("machine.exec");
  const read = useMemo(() => {
    if (dir === undefined || !able) return null;
    const params = { line: listFilesLine(), cwd: dir, ...(machine === undefined ? {} : { on: machine }), timeout: 20 };
    return (): Promise<FileListing> =>
      connection
        .call("machine.exec", params)
        .then((done): FileListing => (done.code === 0 ? { kind: "read", files: parseListing(done.stdout) } : FAILED))
        .catch(() => FAILED);
  }, [connection, machine, dir, able]);
  const listing = useLatestRead(read);
  if (dir === undefined) return NO_FOLDER;
  return able ? (listing ?? READING) : NEEDS_CORE;
}
