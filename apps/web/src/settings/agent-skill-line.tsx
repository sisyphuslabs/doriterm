import type { HcConnection } from "@doriface/client";
import { HOST_INFO_DOC, type SkillStatus, messageOf } from "@doriface/protocol";
import { Button } from "@doriface/ui";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { rosterFor } from "../roster/rosters.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { readSkill, requestSkill, type SkillLink, skillLine } from "./agent-skill.ts";

type Read = { readonly skill: SkillStatus | undefined } | null;

/** A machine's row pieces for the agent skill: a line under its state and the Install or Update button. */
export interface SkillParts {
  readonly line: ReactNode;
  readonly action: ReactNode;
}

const NONE: SkillParts = { line: null, action: null };

/** Renders the skill line and action for what was read; pure, so a test can render each state. */
export function skillParts(
  read: Read,
  busy: boolean,
  error: string | undefined,
  onInstall: () => void,
  name: string,
): SkillParts {
  const line = read === null ? null : skillLine(read.skill);
  if (line === null) return NONE;
  const label = line.action === "update" ? "Update" : "Install";
  // One request installs and updates every skill the host carries, so the button names them all.
  return {
    line: (
      <>
        {line.lines.map((text) => (
          <span key={text} className="block">
            {text}
          </span>
        ))}
        {error === undefined ? null : <span className="block text-status-blocked-text">{error}</span>}
      </>
    ),
    action:
      line.action === null ? null : (
        <Button variant="secondary" loading={busy} aria-label={`${label} agent skill on ${name}`} onClick={onInstall}>
          {label}
        </Button>
      ),
  };
}

interface SkillSource {
  readonly connection: HcConnection;
  readonly machine: string | undefined;
}

interface SkillRow {
  readonly source: SkillSource;
  readonly read: Read;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly install: () => void;
}

/** Each visit owns its roster listeners, pending reads and install result. */
function watchSkill(source: SkillSource, show: (row: SkillRow) => void): () => void {
  const { connection, machine } = source;
  const roster = rosterFor(connection);
  const link: SkillLink = {
    call: connection.call.bind(connection),
    onDoc: (listener) => roster.onDoc(listener),
    onGap: (listener) => roster.onGap(listener),
  };
  let live = true;
  let latest = 0;
  let read: Read = null;
  let busy = false;
  let error: string | undefined;
  const publish = (): void => {
    if (live) show({ source, read, busy, error, install });
  };
  const install = async (): Promise<void> => {
    if (!live || busy) return;
    busy = true;
    error = undefined;
    publish();
    try {
      const skill = await requestSkill(link, machine);
      // The host answers with the new status before it rewrites its document.
      latest += 1;
      read = { skill };
      trackFeatureUsed("skill_install");
    } catch (cause) {
      error = messageOf(cause);
    } finally {
      busy = false;
      publish();
    }
  };
  const refresh = async (): Promise<void> => {
    const request = ++latest;
    const next = await readSkill(link, machine);
    if (request !== latest) return;
    read = next;
    publish();
  };
  const stop = roster.subscribe(() => undefined);
  const offDoc = link.onDoc((on, doc) => {
    if (on === (machine ?? null) && doc === HOST_INFO_DOC) void refresh();
  });
  const offGap = link.onGap(() => void refresh());
  void refresh();
  return () => {
    live = false;
    offGap();
    offDoc();
    stop();
  };
}

export function useAgentSkill(connection: HcConnection | null, machine: string | undefined, name: string): SkillParts {
  const source = useMemo(() => (connection === null ? null : { connection, machine }), [connection, machine]);
  const [row, setRow] = useState<SkillRow>();
  useEffect(() => (source === null ? undefined : watchSkill(source, setRow)), [source]);
  return row?.source === source ? skillParts(row.read, row.busy, row.error, row.install, name) : NONE;
}

/** Hands a machine's row its skill parts; a component, so a list can give each row its own reads. */
export function AgentSkill({
  connection,
  machine,
  name,
  children,
}: {
  readonly connection: HcConnection | null;
  readonly machine: string | undefined;
  readonly name: string;
  readonly children: (parts: SkillParts) => ReactNode;
}) {
  return children(useAgentSkill(connection, machine, name));
}
