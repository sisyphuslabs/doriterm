// A machine's file helpers: on its executor where it runs (artifacts carry the bytes, a
// token is enforced there), else the caller-side hc path, which a token-scoped machine never takes.
import { onCallerSide } from "./capability-scope.ts";
import { writeOnExecutor } from "./artifact-write.ts";
import { executorFirst, type Executor } from "./executor.ts";
import {
  readBytes,
  readHandle,
  readText,
  write,
  type ReadHandle,
  type ReadOptions,
} from "./files.ts";
import type { MachineRow } from "./machine-row.ts";
import type { Remote } from "./remote.ts";

type On = <T>(operation: string, work: () => Promise<T>) => Promise<T>;

export const machineFiles = (remote: Remote, row: MachineRow, executor: Executor, on: On) => {
  // The composed helpers that have no executor op yet run on the caller side only.
  const composed = <T>(operation: string, work: () => Promise<T>): Promise<T> =>
    on(operation, () => onCallerSide(remote, operation, work));
  return {
    readBytes: (path: string, options?: ReadOptions) =>
      composed("files.readBytes", () => readBytes(remote, path, options)),
    readText: (path: string, options?: ReadOptions) =>
      composed("files.read", () => readText(remote, path, options)),
    readHandle: (path: string, options?: ReadOptions) =>
      composed("files.readHandle", () => readHandle(remote, path, options)),
    write: (
      path: string,
      content: string | Uint8Array | ReadHandle,
      options?: { readonly createParentDirs?: boolean },
    ) =>
      on("files.write", () =>
        executorFirst(
          executor,
          remote,
          row.id,
          "files.write",
          () =>
            writeOnExecutor(executor, remote, row.id, {
              path,
              content,
              createParentDirs: options?.createParentDirs ?? false,
            }),
          () => write(remote, path, content, options),
        ),
      ),
  };
};
