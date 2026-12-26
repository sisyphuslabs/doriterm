import { useEffect, useState } from "react";

/** A switch the desktop shell keeps across launches: its saved value, and changing it. */
export interface SavedSwitch {
  read(): Promise<boolean>;
  /** Resolves false when the shell did not keep it. */
  set(enabled: boolean): Promise<boolean>;
}

/**
 * The switch's state: null until the shell's saved answer arrives, so it takes no click before then, and back to what it
 * was when the shell did not keep a change. `name` labels its console errors.
 */
export function useSavedSwitch(setting: SavedSwitch, name: string) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    setting.read().then(
      (saved) => live && setEnabled(saved),
      (error: unknown) => console.error(`${name}: ${String(error)}`),
    );
    return () => {
      live = false;
    };
  }, [setting, name]);
  const change = (checked: boolean): void => {
    setEnabled(checked);
    setting.set(checked).then(
      (kept) => kept || setEnabled(!checked),
      (error: unknown) => {
        console.error(`${name}: ${String(error)}`);
        setEnabled(!checked);
      },
    );
  };
  return { enabled, change };
}
