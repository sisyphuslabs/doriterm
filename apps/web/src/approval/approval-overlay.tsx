import type { HcConnection } from "@doriface/client";
import { ApprovalBanner, approvalAnnouncement } from "@doriface/ui";
import { useEffect, useState } from "react";
import type { Session } from "../workspace/model.ts";
import { canOpenFile, FileView } from "./file-view.tsx";
import { useApproval } from "./use-approval.ts";
import { WAITING_ANNOUNCEMENT, waitsOnKeys } from "./waiting-keys.ts";
import { WaitingKeysStrip } from "./waiting-keys-strip.tsx";

/**
 * Where the keys strip goes: `over` floats it at the top of the pane (desktop and tablet); `below` lays it out after
 * the output, between the terminal and the phone's key bar, so it covers no line (Notion mockup P4, #3113). The approval
 * card always floats: laid out in the flow it would resize the terminal as it appears, and the agent's redraw moves the
 * marked prompt, so the answer would find it gone and press nothing.
 */
export type ApprovalPlacement = "over" | "below";

const PLACED: Readonly<Record<ApprovalPlacement, string>> = {
  over: "pointer-events-none absolute inset-x-2 top-2 z-10 flex max-h-[calc(100%-1rem)] flex-col items-center",
  below: "pointer-events-none relative z-10 flex max-h-[50%] min-h-0 flex-none flex-col items-center px-2 pb-2",
};

/**
 * The card shown with a terminal while its agent waits on a person; the terminal stays usable. Its polite live
 * region is mounted, empty, for as long as the terminal is shown, and the text is written into it after each change,
 * so screen readers announce the prompt appearing and every state after it, or the keys strip appearing where no card is.
 */
export function ApprovalOverlay({
  connection,
  terminal,
  placement = "over",
}: {
  connection: HcConnection;
  terminal: Session;
  placement?: ApprovalPlacement;
}) {
  const { approval, card } = useApproval(connection, terminal);
  const keys = waitsOnKeys(terminal, card);
  const said =
    approval !== undefined
      ? approvalAnnouncement(approval.mark.prompt, approval.state)
      : keys
        ? WAITING_ANNOUNCEMENT
        : "";
  const [announced, setAnnounced] = useState("");
  const [file, setFile] = useState<string | undefined>(undefined);
  useEffect(() => setAnnounced(said), [said]);
  return (
    <>
      <p data-approval-live={terminal.address} aria-live="polite" aria-atomic="true" className="sr-only">
        {announced}
      </p>
      {keys ? (
        <div className={PLACED[placement]}>
          <WaitingKeysStrip connection={connection} address={terminal.address} />
        </div>
      ) : null}
      {approval === undefined ? null : (
        <div data-approval={terminal.address} className={PLACED.over}>
          <ApprovalBanner
            prompt={approval.mark.prompt}
            state={approval.state}
            cwd={approval.mark.cwd}
            onAnswer={approval.answer}
            onDismiss={approval.dismiss}
            onOpenFile={setFile}
            canOpenFile={canOpenFile}
            className="pointer-events-auto min-h-0 w-full max-w-2xl"
          />
        </div>
      )}
      {approval === undefined || file === undefined ? null : (
        <FileView
          connection={connection}
          terminal={terminal.address}
          cwd={approval.mark.cwd}
          path={file}
          onClose={() => setFile(undefined)}
        />
      )}
    </>
  );
}
