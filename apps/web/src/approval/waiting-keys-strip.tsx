import type { HcConnection } from "@doriface/client";
import { WaitingKeysCard } from "@doriface/ui";
import { useMemo, useState, useSyncExternalStore } from "react";
import { mirroredScreen, onMirroredScreen } from "../terminal/mirrored-screens.ts";
import { latestPress, promptStore, WAITING_KEYS } from "./waiting-keys.ts";

/** The waiting agent's prompt line on the page's screen, kept current as output lands. */
function usePromptLine(address: string): string | undefined {
  const screen = useSyncExternalStore(
    (changed) => onMirroredScreen(address, changed),
    () => mirroredScreen(address),
  );
  const prompt = useMemo(() => promptStore(screen), [screen]);
  return useSyncExternalStore(prompt.subscribe, prompt.snapshot);
}

/**
 * The card for a terminal whose agent waits on a person with no dialog to draw (#1527), in the answer card's
 * family (#3269). It sends the person to the terminal for the answer; each tap on it presses exactly that key in the terminal and nothing else, and shows on the key until the
 * agent draws again; the card goes once the agent stops waiting. When the latest press fails the card says so, and it
 * can be tapped again.
 */
export function WaitingKeysStrip({
  connection,
  address,
  part,
}: {
  readonly connection: HcConnection;
  readonly address: string;
  /** The agent drew only part of its question, for want of rows. */
  readonly part: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [pressed, setPressed] = useState<string | undefined>(undefined);
  const [send] = useState(() => latestPress(setFailed));
  const prompt = usePromptLine(address);
  const press = (key: string) => {
    setPressed(key);
    const stop = mirroredScreen(address)?.onWritten(() => {
      stop?.();
      setPressed((now) => (now === key ? undefined : now));
    });
    send(() => connection.call("terminal.keys", { terminal: address, keys: [key] }));
  };
  return (
    <WaitingKeysCard
      data-waiting-keys={address}
      prompt={part ? undefined : prompt}
      part={part}
      keys={WAITING_KEYS}
      pressed={pressed}
      failed={failed}
      onPress={press}
      className="pointer-events-auto w-full max-w-2xl"
    />
  );
}
