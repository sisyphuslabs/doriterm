import { parseThemeFile, resolveTheme } from "@doriface/ui";
import { appearanceStore } from "../appearance/appearance.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";

// Keep selection order across Settings visits. A failed file is reported to its caller and never blocks a retry.
let pending = Promise.resolve();

export function importThemeFile(file: File): Promise<void> {
  const apply = () => applyTheme(file);
  pending = pending.then(apply, apply);
  return pending;
}

/** Validates a herdr-app theme file, stores it and selects it as the pick of its kind, shown at once. */
async function applyTheme(file: File): Promise<void> {
  const json: unknown = JSON.parse(await file.text());
  const kind = resolveTheme(parseThemeFile(json)).light ? "light" : "dark";
  const name = file.name.replace(/\.json$/i, "");
  const id = `custom:${name}`;
  appearanceStore.update(({ custom }) => ({
    custom: [...custom.filter((entry) => entry.id !== id), { id, name, file: json }],
    [kind]: id,
    mode: kind,
  }));
  trackFeatureUsed("theme_change");
}
