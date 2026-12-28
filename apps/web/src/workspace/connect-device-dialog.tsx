import type { HcConnection } from "@doriface/client";
import type { Terminal } from "@doriface/protocol";
import { Button, Dialog, Notice, QrCode, SegmentedControl, Spinner } from "@doriface/ui";
import { type ReactNode, useMemo, useState } from "react";
import { useConnectionSettings } from "../connection/store.ts";
import { desktopPairOffer } from "../desktop/pair-bridge.ts";
import { InviteField } from "../pair/invite-field.tsx";
import { qrModules } from "../pair/qr.ts";
import { AgentInvite } from "../settings/agent-invite.tsx";
import { JoinCommandBlock } from "./join-command-block.tsx";
import { useJoinOffer, webInviteLink } from "./join-command.ts";
import type { MachineEntry } from "../roster/machine-entries.ts";
import { useMachines } from "../roster/use-machines.ts";
import { useWidthTier } from "../layout/width-tier.ts";
import type { ConnectDeviceTab } from "../roster/use-machines.ts";

const NO_TERMINALS: readonly Terminal[] = [];

export interface ConnectDeviceDialogProps {
  readonly open: boolean;
  /** The kind it opens on: Devices' Pair a phone opens Phone or browser, its Add machine opens Computer. */
  readonly tab?: ConnectDeviceTab;
  readonly onClose: () => void;
  readonly connection: HcConnection;
  readonly machines: readonly MachineEntry[];
}

/**
 * On a phone the sheet rises from the bottom edge and covers down to the safe area, scrolling inside itself, so no line
 * of the page under it shows below its edge (#2949 review, the agent tab's 390 review).
 */
const SHEET_CLASS =
  "top-auto bottom-0 left-0 w-full max-w-none translate-x-0 translate-y-0 rounded-b-none border-x-0 border-b-0 max-h-[calc(100dvh-var(--safe-top,0px)-1rem)] pb-[calc(var(--safe-bottom,0px)+1.25rem)]";

const KINDS = [
  { value: "phone", label: "Phone or browser" },
  { value: "computer", label: "Computer" },
  { value: "agent", label: "AI agent" },
] as const;

/**
 * The room an invite takes, from the sheet's first frame on: what is said before there is one (or why there is none) sits
 * in it. The sheet stands on the screen's bottom edge on a phone, so one that grew as the invite came moved its tabs
 * away from under a finger, and the tap was lost (#3265).
 */
function InviteRoom({ children }: { readonly children: ReactNode }) {
  return (
    <div className="grid">
      <div aria-hidden className="invisible col-start-1 row-start-1">
        <InviteBody link="" modules={NO_MODULES} copied={false} onCopy={() => undefined} />
      </div>
      <div className="col-start-1 row-start-1">{children}</div>
    </div>
  );
}

/** A phone or browser joins with a link it opens (or a QR it scans), then waits for the owner's approval. */
function PhoneInvite({ connection, open }: { readonly connection: HcConnection; readonly open: boolean }) {
  const offer = useJoinOffer(connection, open, true);
  const [copied, setCopied] = useState(false);
  const link = offer.phase === "ready" ? webInviteLink(offer.link) : null;
  const modules = useMemo(() => (link === null ? null : qrModules(link)), [link]);
  if (offer.phase === "asking")
    return (
      <InviteRoom>
        <p role="status" className="flex items-center gap-2 text-prose text-muted-foreground">
          <Spinner /> Opening an invite…
        </p>
      </InviteRoom>
    );
  if (offer.phase === "failed")
    return (
      <InviteRoom>
        <Notice tone="warning" title="Could not open an invite">
          {offer.reason}
        </Notice>
      </InviteRoom>
    );
  if (offer.phase === "expired")
    return (
      <InviteRoom>
        <Notice tone="warning" title="The invite expired">
          Close this and open it again for a new one.
        </Notice>
      </InviteRoom>
    );
  if (offer.phase === "joined")
    return (
      <InviteRoom>
        <Notice title={`${offer.name} joined`}>It reaches your terminals now.</Notice>
      </InviteRoom>
    );
  if (link === null || modules === null) return null;
  return (
    <InviteBody
      link={link}
      modules={modules}
      copied={copied}
      onCopy={() => void navigator.clipboard.writeText(link).then(() => setCopied(true))}
    />
  );
}

const NO_MODULES: readonly (readonly boolean[])[] = [];

function InviteBody({
  link,
  modules,
  copied,
  onCopy,
}: {
  readonly link: string;
  readonly modules: readonly (readonly boolean[])[];
  readonly copied: boolean;
  readonly onCopy: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <QrCode
        modules={modules}
        label="Invite QR code"
        className="w-36 shrink-0 self-center border border-border p-1 sm:self-start"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <p className="text-prose text-foreground">Scan it, or open this link on the phone or in the browser.</p>
        <code
          data-selectable="all"
          aria-label="Invite link"
          className="block truncate rounded-md border border-border bg-surface px-2.5 py-2 font-mono text-sm"
        >
          {link || "\u00a0"}
        </code>
        <div className="flex items-center gap-3">
          <Button variant="secondary" onClick={onCopy}>
            {copied ? "Copied" : "Copy link"}
          </Button>
          <span className="text-prose text-muted-foreground">Works once, for 10 minutes.</span>
        </div>
        <p className="text-prose text-muted-foreground">
          It asks to join, with a code to compare. You approve it here or on any of your devices.
        </p>
      </div>
    </div>
  );
}

/**
 * The one place to connect anything to this mesh (#2939): a phone or browser joins with an invite link and the
 * owner's approval; a computer joins with one command (#668) or from an invite it already holds (#2795).
 */
export function ConnectDeviceDialog({ open, tab = "phone", onClose, connection, machines }: ConnectDeviceDialogProps) {
  const [shown, setShown] = useState<ConnectDeviceTab>(tab);
  // Each opening starts on the kind it was opened for; a switch made while it is open stays until it closes.
  const [openedOn, setOpenedOn] = useState<ConnectDeviceTab | null>(null);
  if (open && openedOn !== tab) {
    setOpenedOn(tab);
    setShown(tab);
  } else if (!open && openedOn !== null) setOpenedOn(null);
  const compact = useWidthTier() === "compact";
  const settings = useConnectionSettings();
  const pair = useMemo(() => desktopPairOffer(), []);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Connect a device"
      description="One invite for a phone, a browser, a computer or an AI agent. A phone or browser waits for your approval."
      className={compact ? SHEET_CLASS : "w-[min(36rem,calc(100%-2rem))]"}
      actions={<Button onClick={onClose}>Done</Button>}
    >
      <div className="flex flex-col gap-5">
        <SegmentedControl label="What to connect" options={KINDS} value={shown} onValueChange={setShown} />
        {shown === "phone" ? (
          <PhoneInvite connection={connection} open={open} />
        ) : shown === "computer" ? (
          <>
            <JoinCommandBlock connection={connection} open={open} machines={machines} />
            <section aria-labelledby="connect-invite" className="flex flex-col gap-3 border-t border-border pt-4">
              <h3 id="connect-invite" className="font-semibold text-foreground">
                Have an invite from another machine?
              </h3>
              <InviteField />
            </section>
          </>
        ) : pair !== null && settings.mode === "loopback" ? (
          <AgentInvite pair={pair} open={open} />
        ) : (
          <p className="text-prose text-pretty text-muted-foreground">
            Open Doriterm on the computer your agent runs on, then come back to this tab there.
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** The sheet for a caller that has the connection but not its machine list (Settings, the join page). */
export function ConnectDeviceSheet({
  connection,
  onClose,
  tab = "phone",
}: {
  readonly connection: HcConnection;
  readonly tab?: ConnectDeviceTab;
  readonly onClose: () => void;
}) {
  const { entries } = useMachines(connection, NO_TERMINALS);
  return <ConnectDeviceDialog open tab={tab} onClose={onClose} connection={connection} machines={entries} />;
}
