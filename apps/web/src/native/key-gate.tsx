import { Button } from "@doriface/ui";
import { Lock } from "lucide-react";
import { type ReactNode, useSyncExternalStore } from "react";
import type { KeyVault } from "../storage/key-vault.ts";

/** Draws the app only once its keys are open; a cancelled prompt leaves the locked screen (#707). */
export function KeyGate({ vault, children }: { readonly vault: KeyVault | null; readonly children: ReactNode }) {
  const phase = useSyncExternalStore(
    (listener) => vault?.subscribe(listener) ?? (() => undefined),
    () => vault?.phase ?? "open",
    () => vault?.phase ?? "open",
  );
  if (vault === null || phase === "open") return children;
  return (
    <main className="grid min-h-dvh place-items-center bg-background p-6 text-foreground">
      <div className="flex w-full max-w-md flex-col gap-4">
        <div className="flex items-center gap-2">
          <Lock aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          <h1 className="text-xl font-semibold">Doriterm is locked</h1>
        </div>
        <p role="status" className="text-prose text-muted-foreground">
          {vault.failure ?? "Unlock it to reach your terminals."}
        </p>
        <Button variant="primary" disabled={phase === "unlocking"} onClick={() => void vault.unlock()}>
          Try again
        </Button>
      </div>
    </main>
  );
}
