import { machineOf } from "@doriface/protocol";
import type { HcConnection } from "@doriface/client";
import { type ReactNode, useState } from "react";
import { TABLET_DEFAULT_KEY_IDS } from "../keybar/catalog.ts";
import { useConnectionSettings } from "../connection/store.ts";
import { useKeyBarSettings } from "../keybar/store.ts";
import { useHostPlatform } from "../terminal/host-os.ts";
import { rememberedHostId } from "../terminal/known-host-os.ts";
import type { TerminalPort } from "../terminal/terminal-port.ts";
import { type Session } from "./model.ts";
import type { PaneSends } from "./pane-sends.ts";
import { PackSheet } from "./pack-sheet.tsx";
import { PhoneKeys, useDraftKey } from "./phone-keys.tsx";
import { useStickyKeys } from "./use-sticky-keys.ts";

export interface TabletKeysProps {
  readonly connection: HcConnection;
  readonly sends: PaneSends;
  readonly terminal: Session;
  /** A viewer can own focus in this tab; then the bar keeps its size but takes no input. */
  readonly active: boolean;
  readonly terminals: readonly Session[];
  readonly onOpen: (address: string) => void;
  /** The mic at the bar's end, before the keyboard's button (the photo). */
  readonly mic?: ReactNode;
}

/**
 * A touch tablet's terminal keys (the design photo, #3319): the phone's bar, docked under the panes, typing into the
 * focused pane. The same row, packs, arrow pad, sessions menu and input card as on a phone.
 */
export function TabletKeys({ connection, sends, terminal, active, terminals, onOpen, mic }: TabletKeysProps) {
  const address = terminal.address;
  const draftKey = useDraftKey(terminal);
  // Read at each press, so a key always reaches the pane in focus now.
  const [port] = useState<{ current: TerminalPort | null }>(() => ({ current: null }));
  port.current = active ? sends.port(address) : null;
  const machine = machineOf(address);
  const settings = useConnectionSettings();
  const host = useHostPlatform(
    connection,
    machine,
    false,
    machine === undefined ? rememberedHostId(settings) : undefined,
  );
  const sticky = useStickyKeys(port, host);
  const keyBar = useKeyBarSettings();
  const [pad, setPad] = useState(false);
  const [packs, setPacks] = useState(false);
  const [card, setCard] = useState(false);
  return (
    <div inert={!active} aria-hidden={active ? undefined : true} className="shrink-0 inert:opacity-50">
      <PhoneKeys
        draftKey={draftKey}
        connection={connection}
        port={port}
        open={false}
        docked="0px"
        bottom="0px"
        host={host}
        sticky={sticky}
        terminals={terminals}
        current={address}
        onOpen={onOpen}
        onMenu={() => undefined}
        pad={pad}
        onPad={setPad}
        onPacks={() => setPacks(true)}
        card={card}
        onCard={setCard}
        deviceKeys={TABLET_DEFAULT_KEY_IDS}
        fixedSlots={false}
        {...(mic === undefined ? {} : { barMic: mic })}
      />
      <PackSheet
        open={active && packs}
        onOpenChange={(open) => {
          setPacks(open);
          if (!open) requestAnimationFrame(() => port.current?.focus());
        }}
        settings={keyBar}
      />
    </div>
  );
}
