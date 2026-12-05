import { lazy, Suspense } from "react";
import { desktopBridge } from "../desktop/bridge.ts";
import { QuietBusy } from "../terminal/quiet-busy.tsx";

const LocalFirstRun = lazy(() =>
  import("./first-run-content.tsx").then((module) => ({ default: module.LocalFirstRun })),
);
const JoinLanding = lazy(() => import("./join-landing.tsx").then((module) => ({ default: module.JoinLanding })));

/**
 * No host yet: in the desktop app, start one here (this computer needs no network, so being offline changes nothing);
 * elsewhere, the command that starts pairing, which does need a network, so an offline device says so above it.
 */
export function FirstRun({ offline = false }: { readonly offline?: boolean }) {
  const bridge = desktopBridge();
  return (
    <Suspense fallback={<QuietBusy label="Opening setup" text="Opening setup…" className="h-dvh bg-background" />}>
      {bridge !== null ? <LocalFirstRun bridge={bridge} offline={offline} /> : <JoinLanding />}
    </Suspense>
  );
}
