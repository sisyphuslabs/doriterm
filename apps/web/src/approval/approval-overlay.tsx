import type { HcConnection } from "@doriface/client";
import { ApprovalBanner, approvalAnnouncement } from "@doriface/ui";
import { type ReactNode, useEffect, useState } from "react";
import type { Session } from "../workspace/model.ts";
import { canOpenFile, FileView } from "./file-view.tsx";
import { useApproval } from "./use-approval.ts";
import { WAITING_ANNOUNCEMENT, waitsOnKeys } from "./waiting-keys.ts";
import { WaitingKeysStrip } from "./waiting-keys-strip.tsx";

/**
 * Floating at the top of the pane (desktop and tablet), or laid out under the output, between the terminal and the
 * phone's key bar (Notion mockup P4, #3113, #3165), where the pane keeps the grid's size so neither one resizes the pty.
 */
const OVER = "pointer-events-none absolute inset-x-2 top-2 z-10 flex max-h-[calc(100%-1rem)] flex-col items-center";
const BELOW = "pointer-events-none relative z-10 flex max-h-[50%] min-h-0 flex-none flex-col items-center px-2 pb-2";

/**
 * The card shown with a terminal while its agent waits on a person; the terminal stays usable. With `output` (a phone)
 * the strip and the card go under the output, handed to the terminal view `output` draws; without it they float. Its
 * polite live region is mounted, empty, for as long as the terminal is shown, and the text is written into it after each
 * change, so screen readers announce the prompt appearing and every state after it, or the keys strip appearing where
 * no card is.
 */
export function ApprovalOverlay({
  connection,
  terminal,
  output,
}: {
  connection: HcConnection;
  terminal: Session;
  output?: (below: ReactNode) => ReactNode;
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
  const placed = output === undefined ? OVER : BELOW;
  const answer =
    !keys && approval === undefined ? null : (
      <>
        {keys ? (
          <div className={placed}>
            <WaitingKeysStrip connection={connection} address={terminal.address} />
          </div>
        ) : null}
        {approval === undefined ? null : (
          <div data-approval={terminal.address} className={placed}>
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
      </>
    );
  return (
    <>
      <p data-approval-live={terminal.address} aria-live="polite" aria-atomic="true" className="sr-only">
        {announced}
      </p>
      {output === undefined ? answer : output(answer)}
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
