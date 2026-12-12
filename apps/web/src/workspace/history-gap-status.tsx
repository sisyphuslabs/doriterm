import { Button, StatusBarItem } from "@doriface/ui";
import { History, Keyboard, X } from "lucide-react";
import type { ReactNode } from "react";
import { dismissHistoryGap, type HistoryGapCause, useHistoryGap } from "../terminal/history-gap-notice.ts";
import { unsentInput } from "../terminal/unsent-notice.ts";

export const GAP_LABEL: Record<HistoryGapCause, string> = {
  reconnect: "Output from while disconnected may be missing",
  stream: "Output from while the terminal reattached may be missing",
};
export const GAP_DETAIL: Record<HistoryGapCause, string> = {
  reconnect:
    "After the reconnect, output older than what could be read back from your host is not in this terminal's history.",
  stream:
    "The terminal's stream ended and it attached again: output older than what could be read back is not in its history.",
};

/** One terminal's note in the desktop status bar: small, outside the terminal, with its own Dismiss (#2257). */
function NoteStatus(props: {
  readonly mark: string;
  readonly icon: ReactNode;
  readonly label: string;
  readonly detail: string;
  readonly onDismiss: () => void;
}) {
  return (
    <span role="status" {...{ [props.mark]: "" }} className="flex min-w-0 items-center gap-1" title={props.detail}>
      <StatusBarItem icon={props.icon}>
        <span className="truncate text-foreground">{props.label}</span>
      </StatusBarItem>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Dismiss"
        title="Dismiss"
        onClick={props.onDismiss}
        className="h-5 px-1 text-muted-foreground"
      >
        <X aria-hidden className="size-3.5" />
      </Button>
    </span>
  );
}

/** The note for the focused terminal when the core could not give back all it printed while away (#2033, #2257). */
export function HistoryGapStatus({ address }: { readonly address: string | null }) {
  const cause = useHistoryGap(address);
  if (address === null || cause === null) return null;
  return (
    <NoteStatus
      mark="data-history-gap-status"
      icon={<History aria-hidden />}
      label={GAP_LABEL[cause]}
      detail={GAP_DETAIL[cause]}
      onDismiss={() => dismissHistoryGap(address)}
    />
  );
}

/** The note for the focused terminal when what was typed for it never reached its program (unsent-notice.ts). */
export function UnsentStatus({ address }: { readonly address: string | null }) {
  const why = unsentInput.use(address);
  if (address === null || why === null) return null;
  return (
    <NoteStatus
      mark="data-unsent-input"
      icon={<Keyboard aria-hidden />}
      label="Typed input was not sent"
      detail={`${why}. Type it again.`}
      onDismiss={() => unsentInput.dismiss(address)}
    />
  );
}
