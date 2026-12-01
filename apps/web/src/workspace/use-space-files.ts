import type { HcConnection } from "@doriface/client";
import { useEffect, useState } from "react";
import { type FileRoot, listFilesLine, parseListing } from "./palette-files.ts";

/**
 * The active space's files, listed once each time the palette opens (null until they arrive, and when the listing
 * fails): run on the space's own machine through hc, so a remote space lists its remote files.
 */
export function useSpaceFiles(connection: HcConnection, root: FileRoot | null): readonly string[] | null {
  const [files, setFiles] = useState<readonly string[] | null>(null);
  const machine = root?.machine;
  const dir = root?.dir;
  useEffect(() => {
    if (dir === undefined || dir === "") return;
    let live = true;
    connection
      .call("machine.exec", {
        line: listFilesLine(),
        cwd: dir,
        ...(machine === undefined ? {} : { on: machine }),
        timeout: 20,
      })
      .then((done) => live && done.code === 0 && setFiles(parseListing(done.stdout)))
      .catch(() => live && setFiles(null));
    return () => {
      live = false;
    };
  }, [connection, machine, dir]);
  return files;
}
