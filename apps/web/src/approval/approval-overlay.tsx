import type { HcConnection } from "@doriface/client";
import { type ApprovalMark, waitsOnApproval } from "@doriface/protocol";
import { ApprovalBanner, type ApprovalPrompt, approvalAnnouncement } from "@doriface/ui";
import { type ReactNode, useEffect, useState } from "react";
import { useCoarsePointer } from "../layout/width-tier.ts";
import type { Session } from "../workspace/model.ts";
import { useAnswerable } from "./answer-ready.ts";
import { FileView } from "./file-view.tsx";
import { useApproval } from "./use-approval.ts";
import { WAITING_ANNOUNCEMENT, waitsOnKeys } from "./waiting-keys.ts";
import { WaitingKeysStrip } from "./waiting-keys-strip.tsx";

/** A path the card can open: absolute, or relative to the agent's directory. `~` is the agent's shell's, not hc's. */
const canOpenFile = (path: string): boolean => path !== "" && !path.startsWith("~");

/**
 * Laid out under the output on every layout, over a phone's key bar and inside a desktop or iPad pane (Notion mockup P4,
 * #3113, #3165, #3184), where the pane keeps the grid's size so neither one resizes the pty.
 */
/**
 * The prompt as the card shows it (mockup P4: badge, question, command, rows). Claude Code's permission body is its own
 * description of the step, which the output right above already shows; Codex's is what the answer applies to (the host,
 * the input), so it stays.
 */
const cardPrompt = (mark: ApprovalMark): ApprovalPrompt =>
  mark.app === "claude-code" && mark.prompt.kind === "permission" && mark.prompt.files.length === 0
    ? { ...mark.prompt, body: "" }
    : mark.prompt;

const BELOW = "pointer-events-none relative z-10 flex min-h-0 flex-col items-center px-2 pb-2";

/**
 * The card shown with a terminal while its agent waits on a person; the terminal stays usable. The strip and the card go
 * under the output, handed to the terminal view `output` draws, so they never cover a line of it. Its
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
  output: (below: ReactNode) => ReactNode;
}) {
  const { approval, card } = useApproval(connection, terminal);
  // No keys strip while the terminal is still connecting or reconnecting: the status it reacts to may be stale, and a
  // key pressed then reaches nothing. A card read from the core's screen stays: it says how its answer went (#3701).
  const touch = useCoarsePointer();
  const waiting = useAnswerable(connection, terminal.address) && waitsOnKeys(terminal, card);
  // A generic blocked status can outlive the prompt. Keep the desktop grid intact unless the agent explicitly asks.
  const keys = waiting && (touch || waitsOnApproval(terminal));
  const said =
    approval !== undefined
      ? approvalAnnouncement(approval.mark.prompt, approval.state)
      : waiting
        ? WAITING_ANNOUNCEMENT
        : "";
  const [announced, setAnnounced] = useState("");
  const [file, setFile] = useState<string | undefined>(undefined);
  useEffect(() => setAnnounced(said), [said]);
  const answer =
    !keys && approval === undefined ? null : (
      <>
        {keys ? (
          <div className={BELOW}>
            <WaitingKeysStrip connection={connection} address={terminal.address} part={card === "part"} />
          </div>
        ) : null}
        {approval === undefined ? null : (
          <div data-approval={terminal.address} className={BELOW}>
            <ApprovalBanner
              prompt={cardPrompt(approval.mark)}
              state={approval.state}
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
      {output(answer)}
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
