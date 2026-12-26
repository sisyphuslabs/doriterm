import { SettingRow, Switch } from "@doriface/ui";
import type { AutoInstallSetting } from "../desktop/update-setting.ts";
import { useSavedSwitch } from "./use-saved-switch.ts";

const TITLE = "Install updates automatically";

/** The desktop app's Install updates automatically: off, a downloaded release waits for a restart or the next quit. */
export function AutoInstallRow({ setting }: { readonly setting: AutoInstallSetting }) {
  const { enabled, change } = useSavedSwitch(setting, "auto install updates");
  return (
    <SettingRow
      inline
      title={TITLE}
      description="After 15 minutes away, Doriterm restarts into a downloaded update, with a minute's warning. Terminals keep running, and connected devices reconnect within seconds."
      control={
        <Switch aria-label={TITLE} checked={enabled ?? false} disabled={enabled === null} onCheckedChange={change} />
      }
    />
  );
}
