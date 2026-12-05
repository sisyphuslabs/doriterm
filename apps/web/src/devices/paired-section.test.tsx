import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DesktopPairedDevice } from "../desktop/pair-bridge.ts";
import type { PairedDevices } from "../settings/use-paired-devices.tsx";
import type { PairedDevicesView } from "../settings/paired-devices.ts";
import { deviceRows } from "./devices-model.ts";
import { PairedSection } from "./paired-section.tsx";

const NOW = Date.UTC(2026, 10, 30, 12);

const phone: DesktopPairedDevice = {
  id: "a1b2",
  name: "iPhone",
  pairedAt: new Date(NOW - 3 * 86_400_000).toISOString(),
  client: "Safari",
  online: true,
  access: "control",
};

const pairedOf = (view: PairedDevicesView): PairedDevices => ({
  view,
  note: null,
  revoking: null,
  ask: () => {},
  revoke: async () => {},
});

const render = (view: PairedDevicesView) =>
  renderToStaticMarkup(
    <PairedSection paired={pairedOf(view)} devices={view.kind === "listed" ? deviceRows(view.devices, NOW) : []} />,
  );

describe("the hub's paired devices", () => {
  test("say why the list is empty or missing instead of showing no rows", () => {
    expect(render({ kind: "empty" })).toContain("No phone or browser is paired with this computer.");
    expect(render({ kind: "failed", reason: "the host did not answer" })).toContain("the host did not answer");
    expect(render({ kind: "unsupported" })).toContain("listed in the desktop app");
  });

  test("list each device with its facts, its state and one Open action named for it", () => {
    const html = render({ kind: "listed", devices: [phone] });
    expect(html).toContain("Safari · paired 3 days ago");
    expect(html).toContain("Can type into lanes");
    expect(html).toContain("Online");
    expect(html).toContain('aria-label="Open iPhone"');
    expect(html).not.toContain("Revoke");
  });
});
