import { Button, EmptyState, cn } from "@doriface/ui";
import { Unplug, WifiOff } from "lucide-react";
import { type ReactNode, use, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { runAction } from "../keys/dispatcher.ts";
import { NO_TERMINALS } from "../roster/terminals-state.ts";
import { machineCause } from "../roster/machine-cause.ts";
import { lastContact, stillRunning, stillRunningDetail } from "./machine-offline-copy.ts";
import { unreachableTitle } from "../roster/machine-state.ts";
import { RetryButton } from "./retry-button.tsx";
import { LiveTerminalsContext } from "../roster/live-terminals.ts";
import { useMachinesContext } from "../roster/use-machines.ts";

export interface MachineOfflineProps {
  readonly machine: string;
  readonly className?: string;
}

const nothing = (): (() => void) => () => undefined;

/**
 * A terminal on an added machine, or that machine's offline notice in its place. A terminal whose machine went offline
 * while it was shown keeps the screen it had: hc redials by itself, and the status bar or the phone's line says the
 * machine is offline, small and outside it (#2033). The notice takes its place only when a person must act (a login, a
 * pairing: machine-cause.ts needsPerson), or when the terminal never had a screen to keep: it was never shown while its
 * machine was online (a view in a hidden tab attaches only once shown, #1187).
 */
export function KeepScreenOffline({
  address,
  machine,
  offline,
  shown,
  children,
}: {
  readonly address: string;
  readonly machine: string | undefined;
  readonly offline: boolean;
  /** On screen now: only a view shown while its machine was connected has attached and drawn a screen to keep. */
  readonly shown: boolean;
  readonly children: ReactNode;
}) {
  const { views } = useMachinesContext();
  const view = machine === undefined ? undefined : views.find((entry) => entry.name === machine);
  const needsPerson = view !== undefined && machineCause(view)?.needsPerson === true;
  // Shown while its machine was connected: only then has the view attached and drawn a screen to keep. A page opened
  // while the machine is away can list its terminal before it knows the machine is offline, and that view drew nothing.
  const drew = !offline && shown && view?.state === "connected";
  const shownAt = useRef<string | null>(drew ? address : null);
  useLayoutEffect(() => {
    if (drew) shownAt.current = address;
  }, [address, drew]);
  if (offline && machine !== undefined && (needsPerson || shownAt.current !== address))
    return <MachineOffline machine={machine} />;
  return children;
}

/**
 * Shown instead of a terminal whose machine cannot be reached. A machine simply out of reach says its terminals still
 * run there and offers Reconnect and Devices; a refusal with a known cause says that cause in plain words instead.
 * Its pane title says unreachable (mockup 08); Remove… lives in the machine's header menu and on its Settings > Machines
 * row, not here, so the pane keeps to the two ways back (#2456, #3195).
 */
export function MachineOffline({ machine, className }: MachineOfflineProps) {
  const { views, retry } = useMachinesContext();
  const live = use(LiveTerminalsContext);
  const read = (): number | undefined => stillRunning(live?.state ?? NO_TERMINALS, machine);
  const running = useSyncExternalStore(live?.subscribe ?? nothing, read, read);
  const view = views.find((entry) => entry.name === machine);
  const cause = view === undefined ? undefined : machineCause(view);
  const unexplained = cause === undefined || cause.unexplained === true;
  const since = view?.since_ms;
  return (
    <div className={cn("flex min-h-0 flex-1 flex-col justify-center bg-card", className)}>
      <EmptyState
        icon={unexplained ? <WifiOff aria-hidden /> : <Unplug aria-hidden />}
        title={cause === undefined || view?.state === "unreachable" ? unreachableTitle(machine) : cause.title}
        description={unexplained ? stillRunningDetail(running) : cause.detail}
        note={typeof since === "number" ? lastContact(since, Date.now()) : undefined}
        actions={
          <>
            {cause?.retryless === true ? null : (
              <RetryButton variant="primary" label="Reconnect" onRetry={() => retry(machine)} />
            )}
            <Button variant="ghost" onClick={() => void runAction("app.devices")}>
              Open Devices
            </Button>
          </>
        }
      />
    </div>
  );
}
