import { IconButton, Menu, MenuItem, MenuSeparator } from "@doriface/ui";
import { useNavigate } from "@tanstack/react-router";
import { Ellipsis, MonitorSmartphone, Plus, Search, Settings } from "lucide-react";
import type { ReactNode } from "react";
import { useActionKeys } from "../keys/use-action-keys.ts";
import { SessionMenuItems } from "./session-menu.tsx";
import { useMachinesContext } from "./use-machines.ts";

interface TabletBarEndProps {
  readonly address: string | null;
  readonly onPalette: () => void;
  /** The tab bar's layout controls a desktop draws as icons (split, inspector), as menu items here. */
  readonly layoutItems: ReactNode;
}

/** A touch tablet's tab bar end (the design photo, #3319): search, then the ⋯ menu. */
export function TabletBarEnd({ address, onPalette, layoutItems }: TabletBarEndProps) {
  const paletteKeys = useActionKeys("app.palette");
  return (
    <>
      <IconButton
        label="Command palette"
        {...(paletteKeys === undefined ? {} : { keys: paletteKeys })}
        icon={<Search />}
        onClick={onPalette}
      />
      <TabletMenu address={address} layoutItems={layoutItems} />
    </>
  );
}

/**
 * A touch tablet's ⋯ (the photo's bar draws no other controls): the layout controls, the focused session's actions,
 * then what a desktop sidebar's footer holds (Devices, Settings, Connect a device), since the photo's sidebar has none.
 */
function TabletMenu({ address, layoutItems }: Omit<TabletBarEndProps, "onPalette">) {
  const machines = useMachinesContext();
  const navigate = useNavigate();
  return (
    <Menu align="end" trigger={<IconButton label="More" icon={<Ellipsis />} />}>
      {layoutItems}
      <MenuSeparator />
      {address === null ? null : (
        <>
          <SessionMenuItems address={address} />
          <MenuSeparator />
        </>
      )}
      <MenuItem icon={<MonitorSmartphone />} onClick={machines.openDevices}>
        Devices
      </MenuItem>
      <MenuItem icon={<Settings />} onClick={() => void navigate({ to: "/settings" })}>
        Settings
      </MenuItem>
      <MenuItem icon={<Plus />} onClick={() => machines.openConnect()}>
        Connect a device
      </MenuItem>
    </Menu>
  );
}
