import { rowReachClass } from "../appearance/row-classes.ts";
import { messageOf } from "@doriface/protocol";
import {
  AA_GRAPHIC,
  ansiTextContrast,
  Button,
  Notice,
  SegmentedControl,
  SettingRow,
  ThemeBrowser,
  type ThemeOption,
  cn,
} from "@doriface/ui";
import { useRef, useState } from "react";
import {
  appearanceStore,
  themeChoices,
  useAppearance,
  type AppearanceMode,
  type Density,
  type TerminalAppearance,
} from "../appearance/appearance.ts";
import { DEFAULT_APPEARANCE } from "../appearance/stored.ts";
import { desktopTakesWindowOpacity } from "../desktop/bridge.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import { useDarkScheme } from "../terminal/use-dark-scheme.ts";
import { importThemeFile } from "./import-theme.ts";
import { SwitchRow } from "./switch-row.tsx";
import { AnimationRow, WindowOpacityRow, TextSizeRow } from "./appearance-rows.tsx";

const MODES = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const satisfies readonly { value: AppearanceMode; label: string }[];

const TERMINALS = [
  { value: "dark", label: "Always dark" },
  { value: "app", label: "Match app" },
] as const satisfies readonly { value: TerminalAppearance; label: string }[];

const DEFAULT_PICKS: ReadonlySet<string> = new Set([DEFAULT_APPEARANCE.dark, DEFAULT_APPEARANCE.light]);

const DENSITIES = [
  { value: "compact", label: "Compact" },
  { value: "comfortable", label: "Comfortable" },
  { value: "spacious", label: "Spacious" },
] as const satisfies readonly { value: Density; label: string }[];

/** Light/dark mode, a dark and a light pick from the theme library, density, text size, and herdr-app theme import. */
export function AppearanceSection() {
  const appearance = useAppearance();
  const systemDark = useDarkScheme();
  const picker = useRef<HTMLInputElement | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const importTheme = async (file: File): Promise<void> => {
    try {
      await importThemeFile(file);
      setImportError(null);
    } catch (cause) {
      setImportError(messageOf(cause));
    }
  };
  const options: ThemeOption[] = [...themeChoices(appearance.custom)].map(([id, { name, source, theme }]) => ({
    id,
    name,
    source: DEFAULT_PICKS.has(id) ? `${source} · Default` : source,
    theme,
  }));
  /** The picks the terminals draw with: only the dark one while they stay dark. */
  const includesLight = appearance.terminal === "app";
  /** Picks whose ANSI text colours fall under 3:1 on their own background, as their project ships them. */
  const faint = options
    .filter((option) => option.id === appearance.dark || (includesLight && option.id === appearance.light))
    .filter((option) => ansiTextContrast(option.theme) < AA_GRAPHIC)
    .map((option) => option.name);
  const shownKind = appearance.mode === "system" ? (systemDark ? "dark" : "light") : appearance.mode;

  return (
    <div className={cn("flex flex-col", rowReachClass)}>
      <SettingRow
        title="Appearance"
        description="System follows this device's light or dark setting."
        control={
          <SegmentedControl
            label="Appearance"
            value={appearance.mode}
            options={MODES}
            onValueChange={(mode) => appearanceStore.update({ mode })}
          />
        }
      />
      <ThemeBrowser
        options={options}
        dark={appearance.dark}
        light={appearance.light}
        defaultKind={shownKind}
        onPick={(id, kind) => {
          trackFeatureUsed("theme_change");
          appearanceStore.update({ [kind]: id, mode: appearance.mode === "system" ? "system" : kind });
        }}
        className={faint.length === 0 ? "border-b border-border" : ""}
      />
      {faint.length === 0 ? null : (
        <p role="note" className="border-b border-border pb-3 text-prose text-pretty text-muted-foreground">
          {faint.join(" and ")} {faint.length === 1 ? "ships" : "ship"} some terminal colours below 3:1 on
          {faint.length === 1 ? " its" : " their"} background. Settings &gt; Terminal &gt; palette overrides any of them
          (3=#rrggbb); minimum-contrast, which would lift them all, is not available in the web terminal yet.
        </p>
      )}
      <SettingRow
        title="Terminal"
        description="Always dark keeps the terminals on the dark theme while the app is light."
        control={
          <SegmentedControl
            label="Terminal appearance"
            value={appearance.terminal}
            options={TERMINALS}
            onValueChange={(terminal) => appearanceStore.update({ terminal })}
          />
        }
      />
      <SettingRow
        title="Density"
        description="Row height in the sidebar, lists and menus. The terminals' text has its own size, below."
        control={
          <SegmentedControl
            label="Density"
            value={appearance.density}
            options={DENSITIES}
            onValueChange={(density) => appearanceStore.update({ density })}
          />
        }
      />
      {desktopTakesWindowOpacity() ? <WindowOpacityRow /> : null}
      <AnimationRow />
      <TextSizeRow />
      <SwitchRow
        title="Show app name"
        description="Show Doriterm beside the icon in the workspace sidebar."
        checked={appearance.showWordmark}
        onCheckedChange={(showWordmark) => appearanceStore.update({ showWordmark })}
      />
      <SettingRow
        title="Import a herdr-app theme"
        description="A herdr-app theme file (.json) imports unchanged."
        control={
          <>
            <input
              ref={picker}
              type="file"
              accept="application/json,.json"
              aria-label="Theme file"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file !== undefined) void importTheme(file);
              }}
            />
            <Button onClick={() => picker.current?.click()}>Choose file…</Button>
          </>
        }
      />
      {importError === null ? null : (
        <Notice tone="error" title="That theme cannot be used">
          {importError}
        </Notice>
      )}
    </div>
  );
}
