import { type SetStateAction, useCallback, useMemo, useState, type RefObject } from "react";
import {
  storedTerminalKey,
  tabAddress,
  tabKey as terminalKey,
  terminalKeyOn,
  type MachineIds,
} from "../roster/tab-keys.ts";

/** The terminals this screen shows as tabs of its own. */
export function useLooseTabs(
  core: string,
  ids: MachineIds,
  idsNow: RefObject<MachineIds>,
): {
  /** Their addresses, without those of a machine that machine.list does not name now. */
  readonly loose: readonly string[];
  readonly setLoose: (change: SetStateAction<readonly string[]>) => void;
} {
  // Terminals opened while their machine's layout took no edits; this screen shows them as tabs of its own. Each is kept
  // by what its terminal is remembered by (tab-keys.ts), as a document tab is, so a machine rename moves it to the new
  // address instead of leaving it on one that no longer exists (#459). `setLoose` takes and gives addresses.
  const [looseKeys, setLooseKeys] = useState<readonly string[]>([]);
  // Loose tabs are kept by terminal key, `local:` only on the route through their core: re-keyed with the view (#2538 review).
  const [looseFor, setLooseFor] = useState(core);
  if (looseFor !== core) {
    setLooseFor(core);
    setLooseKeys((keys) => keys.map((key) => terminalKeyOn(storedTerminalKey(key, looseFor), core)));
  }
  const loose = useMemo(
    () =>
      looseKeys.flatMap((key) => {
        const address = tabAddress(key, ids);
        return address === undefined ? [] : [address];
      }),
    [looseKeys, ids],
  );
  const setLoose = useCallback(
    (change: SetStateAction<readonly string[]>): void => {
      setLooseKeys((keys) => {
        const now = idsNow.current;
        const held = keys.map((key) => ({ key, address: tabAddress(key, now) }));
        const before = held.flatMap(({ address }) => (address === undefined ? [] : [address]));
        const after = typeof change === "function" ? change(before) : change;
        const next = new Set(after);
        const previous = new Set(before);
        // A key whose machine machine.list does not name now stays until it does.
        const kept = held.filter(({ address }) => address === undefined || next.has(address)).map(({ key }) => key);
        const added = after.filter((address) => !previous.has(address)).map((address) => terminalKey(address, now));
        return [...kept, ...added];
      });
    },
    [idsNow],
  );
  return { loose, setLoose };
}
