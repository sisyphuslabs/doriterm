import { Notice } from "@doriface/ui";
import { meshLeaveWords } from "@doriface/protocol";
import { Fragment } from "react";
import { leaveInPowerShell } from "../desktop/mesh-join.ts";
import { Command } from "./mesh-rows.tsx";

const LEAVE_COMMAND_LABEL = "Copy the command that leaves the mesh";

/** Lines as the host wrote them, keeping each line break. */
function KeptLines({ text }: { readonly text: string }) {
  return (
    <>
      {text.split("\n").map((line, index) => (
        <Fragment key={index}>
          {index === 0 ? null : <br />}
          {line}
        </Fragment>
      ))}
    </>
  );
}

/**
 * A refusal with the host's leave command, when it sent one as data: the command takes its place inside the text when
 * that text holds it verbatim, else the whole text stands first and the command below; without `leave`, text only.
 */
export function JoinRefusal({ text, leave }: { readonly text: string; readonly leave?: string | undefined }) {
  if (leave === undefined) return <KeptLines text={text} />;
  const at = text.indexOf(leave);
  if (at === -1)
    return (
      <>
        <KeptLines text={text} />
        <Command command={leave} label={LEAVE_COMMAND_LABEL} />
      </>
    );
  const before = text.slice(0, at).trimEnd();
  const after = text.slice(at + leave.length).trimStart();
  return (
    <>
      {before === "" ? null : (
        <span className="block">
          <KeptLines text={before} />
        </span>
      )}
      <Command command={leave} label={LEAVE_COMMAND_LABEL} />
      {after === "" ? null : (
        <span className="block">
          <KeptLines text={after} />
        </span>
      )}
    </>
  );
}

/** This computer was in that mesh already: nothing changed, and the host's leave command sits below when it sent one. */
export function JoinAlready({ leave }: { readonly leave?: string | undefined }) {
  return (
    <Notice title="This computer is in this mesh already; nothing changed.">
      {meshLeaveWords(leaveInPowerShell(leave)).already}
      {leave === undefined ? null : <Command command={leave} label={LEAVE_COMMAND_LABEL} />}
    </Notice>
  );
}
