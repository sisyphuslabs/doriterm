import { useState } from "react";
import { ColorSwatch, PaletteEditor, SettingRow, Switch } from "../../src/index.ts";
import { FORCED } from "../data.ts";
import { Cell, Row, Section } from "./specimen.tsx";

const SAMPLE = "#9fb4e6";
const PALETTE = Array.from({ length: 16 }, (_, index) => `var(--term-color-${index})`);

/** The parts of the Ghostty-grade terminal settings, each in the states it ships with. */
export function TerminalSettingsParts() {
  const [slot, setSlot] = useState(4);
  return (
    <Section title="Terminal settings parts">
      <Row>
        {FORCED.map((state) => (
          <Cell key={state.label} label={`ColorSwatch · ${state.label}`}>
            <ColorSwatch color={SAMPLE} label="cursor" value={SAMPLE} data-force={state.force} className="w-28" />
          </Cell>
        ))}
        <Cell label="ColorSwatch · selected">
          <ColorSwatch color={SAMPLE} label="cursor" value={SAMPLE} selected className="w-28" />
        </Cell>
        <Cell label="ColorSwatch · disabled">
          <ColorSwatch color={SAMPLE} label="cursor" value={SAMPLE} disabled className="w-28" />
        </Cell>
      </Row>
      <Cell label="PaletteEditor · ansi 4 selected" className="items-stretch">
        <PaletteEditor colors={PALETTE} selected={slot} onSelect={setSlot} showValues={false} />
      </Cell>
      <div className="flex flex-col">
        <SettingRow
          inline
          title="Blink"
          configKey="cursor-style-blink"
          control={<Switch aria-label="Blink" defaultChecked />}
        />
        <SettingRow
          inline
          title="Thicken glyphs"
          configKey="font-thicken"
          disabledReason="Only Ghostty's macOS renderer can thicken strokes."
          control={(reason) => <Switch aria-label="Thicken glyphs" disabled {...reason} />}
        />
      </div>
    </Section>
  );
}
