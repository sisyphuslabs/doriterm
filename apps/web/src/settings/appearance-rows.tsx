import { type MotionStyle, Button, IconButton, SegmentedControl, SettingRow } from "@doriface/ui";
import { Minus, Plus } from "lucide-react";
import { appearanceStore, useAppearance } from "../appearance/appearance.ts";
import { WINDOW_OPACITY } from "../appearance/stored.ts";
import { useSystemReducedMotion } from "../appearance/use-system-reduced-motion.ts";
import { useTerminalConfig } from "../ghostty/config-store.ts";
import { isDefault, single } from "../ghostty/config.ts";
import { useActionKeys } from "../keys/use-action-keys.ts";
import { stepTerminalFont } from "../workspace/terminal-text-size.ts";

const MOTIONS = [
  { value: "snappy", label: "Snappy" },
  { value: "natural", label: "Natural" },
  { value: "off", label: "Off" },
] as const satisfies readonly { value: MotionStyle; label: string }[];

/** The Animation style; the system's Reduce Motion holds it at Off and says so. */
export function AnimationRow() {
  const appearance = useAppearance();
  const systemReduces = useSystemReducedMotion();
  return (
    <SettingRow
      title="Animation"
      description={
        systemReduces
          ? "Reduce Motion is on in this device's settings, so screens cross-fade instead of moving."
          : "Snappy shortens every motion; Off cross-fades instead of moving screens and panels."
      }
      control={
        <SegmentedControl
          label="Animation"
          value={systemReduces ? "off" : appearance.motion}
          options={MOTIONS}
          disabled={systemReduces}
          onValueChange={(motion) => appearanceStore.update({ motion })}
        />
      }
    />
  );
}

/** How opaque the desktop workspace is over the window's material: one value for the sidebar, the bars and terminals. */
export function WindowOpacityRow() {
  const opacity = useAppearance().windowOpacity ?? WINDOW_OPACITY.default;
  return (
    <SettingRow
      title="Window opacity"
      description="How much the sidebar, tab bar, status bar and terminals cover the system material behind the window. It shows on macOS and Windows 11 unless Reduce transparency is on."
      control={
        <div className="flex items-center gap-2">
          <input
            type="range"
            aria-label="Window opacity"
            min={WINDOW_OPACITY.min}
            max={WINDOW_OPACITY.max}
            step={1}
            value={opacity}
            onChange={(event) => appearanceStore.update({ windowOpacity: event.currentTarget.valueAsNumber })}
            className="w-40 accent-foreground"
          />
          <output data-numeric className="min-w-10 text-right text-sm text-foreground tabular-nums">
            {opacity}%
          </output>
        </div>
      }
    />
  );
}

/**
 * The terminals' text size beside the other display choices, stepped as the zoom keys step it; Settings > Terminal has
 * the same font-size among its other keys.
 */
export function TextSizeRow() {
  const config = useTerminalConfig();
  const smaller = useActionKeys("app.zoom_out");
  const larger = useActionKeys("app.zoom_in");
  return (
    <SettingRow
      title="Text size"
      description="The terminals' font size, in points."
      control={
        <div className="flex items-center gap-1">
          <IconButton
            label="Smaller terminal text"
            {...(smaller === undefined ? {} : { keys: smaller })}
            icon={<Minus />}
            onClick={() => stepTerminalFont("app.zoom_out")}
          />
          <output data-numeric className="min-w-14 text-center text-sm text-foreground tabular-nums">
            {single(config, "font-size")} pt
          </output>
          <IconButton
            label="Larger terminal text"
            {...(larger === undefined ? {} : { keys: larger })}
            icon={<Plus />}
            onClick={() => stepTerminalFont("app.zoom_in")}
          />
          <Button
            variant="ghost"
            disabled={isDefault(config, "font-size")}
            onClick={() => stepTerminalFont("app.zoom_reset")}
          >
            Reset
          </Button>
        </div>
      }
    />
  );
}
