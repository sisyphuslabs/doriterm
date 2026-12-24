import { Button, buttonVariants, Notice } from "@doriface/ui";
import { lazy, Suspense, useState, useTransition } from "react";
import { useConnection } from "../connection/store.ts";
import { isIos, runsInstalled } from "../device/install.ts";
import { usePairsAgain } from "../mesh/earlier-identity.ts";
import { useStorageMark } from "../storage/storage-mark.ts";
import { RestoreEntry } from "../restore/restore-entry.tsx";
import type { PairingOffer } from "./fragment.ts";
import { InviteField } from "./invite-field.tsx";
import { StorageMarkNotice } from "./storage-mark-notice.tsx";

const ConnectDeviceSheet = lazy(() =>
  import("../workspace/connect-device-dialog.tsx").then((module) => ({ default: module.ConnectDeviceSheet })),
);

function InstalledNotice() {
  const ios = isIos();
  return (
    <p className="max-w-measure text-prose text-muted-foreground">
      This app has its own storage, so it starts as a device of its own and is not paired with anything yet.
      {ios
        ? " An app added to the Home Screen keeps separate storage from the Safari tab you installed it from, which is why it asks again."
        : " An installed app keeps separate storage from the tab you installed it from, which is why it asks again."}{" "}
      {ios
        ? "If this app was paired before, iOS cleared its data (it can do that to a Home Screen app's storage), so it needs pairing once more; your machines and their terminals are untouched."
        : "If this app was paired before, the browser cleared its data, so it needs pairing once more."}{" "}
      Opening or pasting an invite below pairs it in place.
    </p>
  );
}

/** The same entry point for a fresh tab and a separate, empty iOS home-screen storage partition. */
export function JoinEntry({ onOffer }: { readonly onOffer: (offer: PairingOffer) => void }) {
  const connection = useConnection();
  const [connecting, setConnecting] = useState(false);
  const [pending, startConnecting] = useTransition();
  const mark = useStorageMark();
  const again = usePairsAgain() && connection.phase === "unconfigured";
  const marked = mark.kind !== "new" && connection.phase === "unconfigured";
  const restoreFirst = marked && mark.kind === "cleared";
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[calc(var(--container-measure)+3rem)] flex-col justify-center gap-5 px-4 py-10 text-base md:px-6">
      <h1 className="text-2xl font-semibold text-balance">Join a mesh</h1>
      <p className="max-w-measure text-base text-muted-foreground">
        Open an invite from a machine you can see, or ask a member for one by a call or in person.
      </p>
      {again ? (
        <Notice tone="info" title="Pair this phone once more">
          Doriterm now keeps this phone's keys behind its lock, and the key from before was never protected that way.
        </Notice>
      ) : marked ? (
        <StorageMarkNotice mark={mark} />
      ) : runsInstalled() && connection.phase === "unconfigured" ? (
        <InstalledNotice />
      ) : null}
      {connection.phase === "open" ? (
        <>
          <Button size="lg" loading={pending} onClick={() => startConnecting(() => setConnecting(true))}>
            Connect a device
          </Button>
          <Suspense fallback={null}>
            {connecting ? (
              <ConnectDeviceSheet connection={connection.connection} onClose={() => setConnecting(false)} />
            ) : null}
          </Suspense>
          <h2 className="border-t border-border pt-4 font-semibold text-foreground">
            Have an invite from another machine?
          </h2>
        </>
      ) : null}
      {restoreFirst ? <RestoreEntry primary /> : null}
      <InviteField onOffer={onOffer} />
      {/* A restore installs into this app's own default slot: offered only to an app with no connection yet. */}
      {restoreFirst || connection.phase !== "unconfigured" ? null : <RestoreEntry primary={false} />}
      {connection.phase === "open" ? null : (
        <a className={buttonVariants({ size: "lg" })} href="/settings#connect">
          From a terminal
        </a>
      )}
    </main>
  );
}
