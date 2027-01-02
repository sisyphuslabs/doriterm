import type { HcConnection } from "@doriface/client";
import { messageOf } from "@doriface/protocol";
import type { ChangesSummary } from "@doriface/protocol/panels";
import type { Command } from "@doriface/ui";
import { useMemo } from "react";
import { type GitRead, readChanges } from "../changes/read-changes.ts";
import type { FileRoot } from "./palette-files.ts";
import { useLatestRead } from "./use-latest-read.ts";

const CHANGE = "change:";

/** What came of reading the active space's changes; a space without a folder has none to read. */
export type SpaceChanges = GitRead<ChangesSummary> | { readonly kind: "no folder" | "reading" };

const READING: SpaceChanges = { kind: "reading" };
const NO_FOLDER: SpaceChanges = { kind: "no folder" };

/** The active space's changes, read once each time the palette opens for them (`wanted`). */
export function useSpaceChanges(connection: HcConnection, root: FileRoot | null, wanted: boolean): SpaceChanges {
  const machine = root?.machine ?? null;
  const dir = root?.dir;
  const read = useMemo(() => {
    if (!wanted || dir === undefined) return null;
    return (): Promise<SpaceChanges> =>
      readChanges(connection, dir, machine).catch((cause: unknown) => ({ kind: "refused", reason: messageOf(cause) }));
  }, [connection, machine, dir, wanted]);
  const changes = useLatestRead(read);
  return dir === undefined ? NO_FOLDER : (changes ?? READING);
}

/** The one row that stands for changes that are not there, and why. */
function instead(changes: SpaceChanges): Pick<Command, "label" | "hint"> {
  switch (changes.kind) {
    case "reading":
      return { label: "Reading the space's changes…" };
    case "no folder":
      return { label: "Can't read changes", hint: "This space has no folder" };
    case "refused":
      return { label: "Can't read changes", hint: changes.reason };
    case "read":
      return { label: "No changed files in this space" };
  }
}

/** The Changes group: one row per changed file, saying how it changed; one disabled row when there is nothing to show. */
export function changesGroup(changes: SpaceChanges): readonly Command[] {
  const files = changes.kind === "read" ? changes.value.files : [];
  if (files.length === 0) return [{ id: `${CHANGE}none`, group: "Changes", disabled: true, ...instead(changes) }];
  return files.map((file) => ({
    id: `${CHANGE}${file.path}`,
    label: file.path,
    group: "Changes",
    hint: `+${file.added} −${file.removed}`,
  }));
}

/** The changed file a Changes row opens, from the space's folder; null for any other row. */
export const changeOfRow = (id: string): string | null =>
  id.startsWith(CHANGE) && id !== `${CHANGE}none` ? id.slice(CHANGE.length) : null;
