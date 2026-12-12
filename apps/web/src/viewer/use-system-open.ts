import type { HcConnection } from "@doriface/client";
import { useToastManager } from "@doriface/ui";
import { useCallback, useEffect, useState } from "react";
import { desktopOpener, type OpenPathMode, openPathProblem } from "../desktop/open-path.ts";

const opener = desktopOpener();

export interface SystemOpen {
  readonly mac: boolean;
  readonly open: (path: string, mode: OpenPathMode) => void;
}

/**
 * Open in default app and Show in folder for the files of `on` (#3411): present only in the desktop app and only once
 * the connection's core is known to be this computer's, so a file of another machine never reaches this shell.
 */
export function useSystemOpen(connection: HcConnection, on: string | null): SystemOpen | null {
  const [local, setLocal] = useState(false);
  const toasts = useToastManager();
  const core = connection.hello.core.id;
  useEffect(() => {
    let current = true;
    setLocal(false);
    opener?.holds(core, on).then(
      (held) => current && setLocal(held),
      () => current && setLocal(false),
    );
    return () => {
      current = false;
    };
  }, [core, on]);
  const open = useCallback(
    (path: string, mode: OpenPathMode) => {
      void opener?.open(path, mode).then((answer) => {
        const problem = openPathProblem(answer);
        return problem === null
          ? undefined
          : toasts.add({ type: "error", title: "Couldn't open the file", description: problem });
      });
    },
    [toasts],
  );
  return opener === null || !local ? null : { mac: opener.mac, open };
}
