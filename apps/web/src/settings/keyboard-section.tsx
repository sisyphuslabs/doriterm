import { Button, Notice, cn } from "@doriface/ui";
import { useState } from "react";
import { useConnection, useConnectionSettings } from "../connection/store.ts";
import { packName } from "../keybar/entries.ts";
import { NewerKeyBarError, useKeyBarError, useKeyBarSettings } from "../keybar/store.ts";
import { asSentence } from "../storage/sentence.ts";
import { useHostPlatform } from "../terminal/host-os.ts";
import { rememberedHostId } from "../terminal/known-host-os.ts";
import { AddKeys } from "./add-keys.tsx";
import { CustomKeySheet } from "./custom-key-sheet.tsx";
import { KeyBarHero } from "./key-bar-hero.tsx";
import { KeyBarList } from "./key-bar-list.tsx";
import { PacksSheet } from "./packs-sheet.tsx";
import { captionClass, sectionStackClass } from "./row-classes.ts";
import { LinkRow, SettingsCard } from "./settings-layout.tsx";

type SheetId = "packs" | "custom" | null;

/**
 * The platform the bar is drawn for: the connected host's, exactly as the terminal decides it, not this phone's. An
 * iPhone is not a Mac, so a preview keyed on the device would promise \`cmd\` to someone whose host has no Command key.
 */
function useBarHost() {
  const state = useConnection();
  const settings = useConnectionSettings();
  const live =
    state.phase === "open"
      ? state.connection
      : state.phase === "connecting" || state.phase === "failed"
        ? state.stale
        : null;
  // With a live line the core's own record answers, so ask for no machine in particular. Only when there is none does the
  // name guess run, and it takes the host's name, never its relay id: hostId is derived from a key, not a machine name.
  return useHostPlatform(
    live,
    live === null && settings.hostName !== "" ? settings.hostName : undefined,
    state.phase !== "open",
    rememberedHostId(settings),
  );
}

/**
 * Settings > Key bar, as mockup P8 draws it (#3185): the bar as the terminal draws it, "In the bar · N" in the bar's
 * order with a grip on every row, Edit for the only place keys are removed, "Add keys" pills, then the packs and the
 * person's own keys.
 */
export function KeyboardSection() {
  const settings = useKeyBarSettings();
  const error = useKeyBarError();
  const host = useBarHost();
  const readOnly = error !== null;
  const [editing, setEditing] = useState(false);
  const [sheet, setSheet] = useState<SheetId>(null);
  const packs = settings.packs.length;
  const own = settings.favorites.length;
  const packsValue =
    packs === 0 ? "None" : settings.activePack === null ? `${packs} on` : packName(settings.activePack);
  return (
    <section aria-label="Key bar" className={sectionStackClass}>
      <div className="flex flex-col gap-2">
        <div className="flex min-h-6 items-end justify-between gap-3">
          {/* A phone's page already has this name as its title, so the caption stays for the wide layout only. */}
          <h2 className={cn(captionClass, "max-md:sr-only")}>Key bar</h2>
          <Button
            variant="ghost"
            disabled={readOnly}
            onClick={() => setEditing(!editing)}
            className="ml-auto text-ring"
          >
            {editing ? "Done" : "Edit"}
          </Button>
        </div>
        <p className="max-w-measure px-(--settings-caption-inset) text-(length:--settings-row-detail) leading-5 text-pretty text-muted-foreground">
          The bar, as the terminal draws it. Swipe it sideways; the mic and keyboard stay at the end.
        </p>
      </div>
      {error === null ? null : error instanceof NewerKeyBarError ? (
        <Notice tone="warning" title="The key bar was saved by a newer version of Doriterm">
          This version shows the default keys and saves no changes, so the newer version's key bar stays as it is.
        </Notice>
      ) : (
        <Notice tone="error" title="Key settings could not be read from this browser's storage">
          Changes are not saved, so the stored keys stay as they are. Reload the page to try again.{" "}
          {asSentence(error.message)}
        </Notice>
      )}
      <KeyBarHero settings={settings} host={host} />
      <KeyBarList settings={settings} host={host} readOnly={readOnly} editing={editing} />
      <AddKeys settings={settings} host={host} readOnly={readOnly} />
      <SettingsCard>
        <LinkRow title="Packs" value={packsValue} onClick={() => setSheet("packs")} />
        <LinkRow title="Your keys" value={own === 0 ? "None" : `${own}`} onClick={() => setSheet("custom")} />
      </SettingsCard>
      <PacksSheet
        open={sheet === "packs"}
        onOpenChange={(open) => setSheet(open ? "packs" : null)}
        settings={settings}
        readOnly={readOnly}
      />
      <CustomKeySheet
        open={sheet === "custom"}
        onOpenChange={(open) => setSheet(open ? "custom" : null)}
        settings={settings}
        readOnly={readOnly}
      />
    </section>
  );
}
