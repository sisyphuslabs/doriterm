import { IconButton, Menu, MenuItem, MenuSeparator } from "@doriface/ui";
import { useNavigate } from "@tanstack/react-router";
import { Ellipsis, MonitorSmartphone, Plus, Search, Settings } from "lucide-react";
import { useActionKeys } from "../keys/use-action-keys.ts";
import { SessionMenuItems } from "./session-menu.tsx";
import { useMachinesContext } from "./use-machines.ts";

/** A touch tablet's tab bar end (the design photo, #3319): search, then the ⋯ menu. */
export function TabletBarEnd({
  address,
  onPalette,
}: {
  readonly address: string | null;
  readonly onPalette: () => void;
}) {
  const paletteKeys = useActionKeys("app.palette");
  return (
    <>
      <IconButton
        label="Command palette"
        {...(paletteKeys === undefined ? {} : { keys: paletteKeys })}
        icon={<Search />}
        onClick={onPalette}
      />
      <TabletMenu address={address} />
    </>
  );
}

/**
 * A touch tablet's ⋯ at the tab bar's end (the design photo, #3319): the focused session's actions, then what the
 * sidebar's footer holds on a desktop (Devices, Settings, Connect a device), since the photo's sidebar has no footer.
 */
export function TabletMenu({ address }: { readonly address: string | null }) {
  const machines = useMachinesContext();
  const navigate = useNavigate();
  return (
    <Menu align="end" trigger={<IconButton label="More" icon={<Ellipsis />} />}>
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
