import { ExtraKeysBar, IconButton } from "@doriface/ui";
import { Mic } from "lucide-react";
import { useState } from "react";
import { activeEntries, specialEntries } from "../keybar/entries.ts";
import { toExtra } from "../keybar/render.tsx";
import type { KeyBarSettings } from "../keybar/settings.ts";
import { MODIFIERS, type HostPlatform } from "../terminal/keys.ts";

export interface KeyBarHeroProps {
  readonly settings: KeyBarSettings;
  readonly host: HostPlatform;
}

const toggle = (latched: readonly string[], id: string): readonly string[] =>
  latched.includes(id) ? latched.filter((entry) => entry !== id) : [...latched, id];

/**
 * The bar itself, drawn by the component the terminal draws and in the same pill, so what the page shows is what the
 * phone will show. Its modifiers latch on a tap to show what latching looks like; nothing here can send anything.
 */
export function KeyBarHero({ settings, host }: KeyBarHeroProps) {
  const [latched, setLatched] = useState<readonly string[]>([]);
  return (
    <div data-key-bar-hero className="-mx-1.5">
      <ExtraKeysBar
        keys={specialEntries(settings, host).map(toExtra)}
        packKeys={activeEntries(settings).map(toExtra)}
        latched={latched}
        keyboardDown
        onInputBox={() => undefined}
        mic={<IconButton label="Dictate" icon={<Mic />} size="md" className="text-foreground" />}
        onKey={(id) => {
          if (MODIFIERS.has(id)) setLatched((current) => toggle(current, id));
        }}
      />
    </div>
  );
}
