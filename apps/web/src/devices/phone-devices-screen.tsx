import { IconButton, Menu, MenuItem } from "@doriface/ui";
import { Plus, Server, Smartphone } from "lucide-react";
import { PhoneRootHeader } from "../workspace/phone-root-header.tsx";
import { PhoneSettingsButton } from "../workspace/phone-tab-bar.tsx";
import { EndedLine } from "../workspace/ended-line.tsx";
import { ConnectionLine } from "../workspace/reconnect-status.tsx";
import { useMachinesContext } from "../roster/use-machines.ts";
import { DevicesHub } from "./devices-hub.tsx";

/**
 * The phone's Devices tab, a root like Agents and Spaces and drawn like them (audit F3): the large title with + and
 * Settings at its end, where + holds Pair a phone and Add machine, then the devices as a list by state, or as the map.
 */
export function PhoneDevicesScreen() {
  const machines = useMachinesContext();
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-sidebar">
      <PhoneRootHeader title="Devices">
        <Menu
          align="end"
          trigger={<IconButton label="Add a device" icon={<Plus />} size="md" className="rounded-full bg-selected" />}
        >
          <MenuItem icon={<Smartphone />} onClick={() => machines.openConnect("phone")}>
            Pair a phone
          </MenuItem>
          <MenuItem icon={<Server />} onClick={() => machines.openConnect("computer")}>
            Add machine
          </MenuItem>
        </Menu>
        <PhoneSettingsButton />
      </PhoneRootHeader>
      <ConnectionLine />
      <EndedLine />
      <main className="flex min-h-0 flex-1 flex-col">
        <DevicesHub phone />
      </main>
    </div>
  );
}
