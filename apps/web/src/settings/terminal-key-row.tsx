import { Badge, IconButton, SettingRow, cn } from "@doriface/ui";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { effective, isDefault, withValues, withoutKey, type TerminalConfig } from "../ghostty/config.ts";
import { terminalConfigStore } from "../ghostty/config-store.ts";
import type { KeyDef } from "../ghostty/schema.ts";
import { KeyControl } from "./terminal-control.tsx";

export function KeyRow({
  def,
  config,
  readOnly,
}: {
  readonly def: KeyDef;
  readonly config: TerminalConfig;
  readonly readOnly: boolean;
}) {
  const [invalid, setInvalid] = useState<string | null>(null);
  const unsupported = def.support.level === "unsupported";
  const changed = !isDefault(config, def.key);
  return (
    <SettingRow
      id={`terminal-${def.key}`}
      className="items-start"
      {...(def.label === undefined ? {} : { configKey: def.key })}
      title={
        <span className="flex flex-wrap items-center gap-2 font-mono">
          {def.label ?? def.key}
          {unsupported ? <Badge>Not applied</Badge> : null}
          {def.support.level === "new-terminals" ? <Badge>New terminals</Badge> : null}
          {/* On the title's line, so the control below has the row's whole width (#2920 review); hidden, not removed,
              while the key is at its default, so nothing moves when it shows. */}
          <IconButton
            label={`Reset ${def.key}`}
            disabled={readOnly}
            icon={<RotateCcw />}
            className={cn("ml-auto", !changed && "invisible")}
            onClick={() => void terminalConfigStore.update((current) => withoutKey(current, def.key))}
          />
        </span>
      }
      description={
        <>
          {def.description}
          {unsupported ? ` ${def.support.reason}` : null}
          {invalid === null ? null : <span className="block text-destructive">{invalid}</span>}
        </>
      }
      control={
        <KeyControl
          def={def}
          values={effective(config, def.key)}
          disabled={unsupported || readOnly}
          onCommit={(values) => {
            setInvalid(null);
            void terminalConfigStore.update((current) => withValues(current, def.key, values));
          }}
          onInvalid={setInvalid}
        />
      }
    />
  );
}
