import type { HcConnection } from "@doriface/client";
import { WaitingKeysCard } from "@doriface/ui";
import { useState, useSyncExternalStore } from "react";
import { mirroredScreen, onMirroredScreen } from "../terminal/mirrored-screens.ts";
import { latestPress, promptLine, WAITING_KEYS } from "./waiting-keys.ts";

const nothing = () => () => undefined;

/** The waiting agent's prompt line on the page's screen, kept current as output lands. */
function usePromptLine(address: string): string | undefined {
  const screen = useSyncExternalStore(
    (changed) => onMirroredScreen(address, changed),
    () => mirroredScreen(address),
  );
  return useSyncExternalStore(screen?.onWritten ?? nothing, () =>
    screen === undefined ? undefined : promptLine(screen.text(), screen.cursorRow()),
  );
}

/**
 * The answer card for a terminal whose agent waits on a person with no dialog to draw (#1527), in the answer card's
 * family (#3269): each tap presses exactly that key in the terminal and nothing else, and shows on the key until the
 * agent draws again; the card goes once the agent stops waiting. When the latest press fails the card says so, and it
 * can be tapped again.
 */
export function WaitingKeysStrip({
  connection,
  address,
  agent,
}: {
  connection: HcConnection;
  address: string;
  agent: string;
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
      agent={agent}
      prompt={prompt}
      keys={WAITING_KEYS}
      pressed={pressed}
      failed={failed}
      onPress={press}
      className="pointer-events-auto w-full max-w-2xl"
    />
  );
}
