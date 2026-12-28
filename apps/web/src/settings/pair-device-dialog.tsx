import { Button, Dialog, Field, Fingerprint, Input, Notice, QrCode } from "@doriface/ui";
import { useMemo, useState } from "react";
import {
  desktopPairOffer,
  type DesktopPairAnswer,
  type DesktopPairOffer,
  type PairOfferRequest,
} from "../desktop/pair-bridge.ts";
import { useConnection } from "../connection/store.ts";
import { WaitingAnswer } from "../workspace/waiting-answer.tsx";
import { qrModules } from "../pair/qr.ts";
import { usePairOffer } from "./use-pair-offer.ts";
import { expiryLine, linkOpens, offerCode, qrLink, slotNote, type PairDeviceView } from "./pair-device.ts";

export interface PairDeviceDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The shell's pairing offer; undefined asks the desktop bridge, null means this build has none. */
  readonly pair?: ((request: PairOfferRequest) => Promise<DesktopPairAnswer>) | null;
}

/**
 * Offers this computer to another device: the host's code, QR code, link, fingerprint and expiry, then the device that
 * used it. Every answer comes from the shell, which asks the running doriface-host over its token-guarded loopback.
 */
export function PairDeviceDialog({ open, onClose, pair }: PairDeviceDialogProps) {
  const ask = useMemo(() => (pair === undefined ? desktopPairOffer() : pair), [pair]);
  const { view, now, again } = usePairOffer(ask, open, "open");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="Pair a device"
      description="The device you pair reaches this computer's terminals through the relay, end to end encrypted."
      className="w-[min(30rem,calc(100%-2rem))]"
      actions={actionsFor(view.kind, onClose, again)}
    >
      <DeviceAnswer view={view} now={now} />
    </Dialog>
  );
}

function DeviceAnswer({ view, now }: { readonly view: PairDeviceView; readonly now: number }) {
  const state = useConnection();
  const connection = state.phase === "open" ? state.connection : null;
  switch (view.kind) {
    case "asking":
      return <p className="text-prose text-muted-foreground">Asking this computer's host for a code…</p>;
    case "offer":
      return <DeviceOffer offer={view.offer} now={now} />;
    case "paired":
      return view.device === null ? (
        <Notice title="Paired" tone="info">
          The device can open this computer's terminals now.
        </Notice>
      ) : (
        <Notice title={`Paired with ${view.device.name}`} tone="info">
          Device {view.device.id}. It can open this computer's terminals now.
        </Notice>
      );
    case "approval":
      return (
        <div className="flex flex-col gap-4">
          <Notice tone="info" title="Waiting for your approval">
            The device that used this offer asks to pair. Approve it here or in Settings, under Machines.
          </Notice>
          {connection === null ? null : <WaitingAnswer connection={connection} kind="device" />}
        </div>
      );
    case "expired":
      return (
        <Notice tone="warning" title="This offer has expired">
          Open a new one to pair a device.
        </Notice>
      );
    case "unavailable":
      return (
        <Notice tone="error" title="This computer's host did not answer">
          {view.reason}
        </Notice>
      );
  }
}

function DeviceOffer({ offer, now }: { readonly offer: DesktopPairOffer; readonly now: number }) {
  const scanned = qrLink(offer);
  const modules = useMemo(() => qrModules(scanned), [scanned]);
  const note = slotNote(offer);
  return (
    <div className="flex flex-col gap-4">
      <QrCode
        modules={modules}
        label="QR code for this computer's pairing link"
        className="mx-auto w-44 border border-border p-1"
      />
      <p
        data-pair-code
        data-selectable="all"
        className="text-center font-mono text-2xl tracking-[0.25em] text-foreground"
      >
        {offerCode(offer)}
      </p>
      <Field label="Pairing link" htmlFor="pair-link" hint={linkOpens(offer.opens)}>
        <div className="flex items-start gap-2">
          <Input
            id="pair-link"
            mono
            readOnly
            value={offer.link}
            className="text-xs"
            onFocus={(event) => event.currentTarget.select()}
          />
          <CopyLink link={offer.link} />
        </div>
      </Field>
      <div className="rounded-lg bg-raised p-4">
        <Fingerprint label="This computer's key (SHA-256)" value={offer.fingerprint.replaceAll(" ", "")} />
        <p className="mt-2 text-prose text-pretty text-muted-foreground">
          The other device shows the same groups before it pairs.
        </p>
      </div>
      {note === undefined ? null : <p className="text-prose text-pretty text-muted-foreground">{note}</p>}
      <p className="text-prose text-muted-foreground">{expiryLine(offer, now)}</p>
    </div>
  );
}

function CopyLink({ link }: { readonly link: string }) {
  const [copied, setCopied] = useState<string>();
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(link);
    } catch {
      setCopied(undefined);
    }
  };
  return (
    <Button variant="secondary" onClick={() => void copy()}>
      {copied === link ? "Copied" : "Copy"}
    </Button>
  );
}

function actionsFor(kind: PairDeviceView["kind"], onClose: () => void, again: () => void) {
  const done = (
    <Button variant="primary" onClick={onClose}>
      Done
    </Button>
  );
  if (kind === "offer" || kind === "paired") {
    return (
      <>
        <Button variant="secondary" onClick={again}>
          {kind === "paired" ? "Pair another device" : "New code"}
        </Button>
        {done}
      </>
    );
  }
  if (kind === "expired" || kind === "unavailable") {
    return (
      <>
        <Button variant="ghost" onClick={onClose}>
          Done
        </Button>
        <Button variant="primary" onClick={again}>
          Try again
        </Button>
      </>
    );
  }
  return done;
}
