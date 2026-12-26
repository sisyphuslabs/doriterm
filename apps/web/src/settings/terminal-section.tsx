import {
  Badge,
  Button,
  IconButton,
  Input,
  Notice,
  SettingRow,
  TerminalPreview,
  cn,
  type TerminalLine,
} from "@doriface/ui";
import { asSentence } from "../storage/sentence.ts";
import { RotateCcw } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { EMPTY_CONFIG, effective, isDefault, withValues, withoutKey, type TerminalConfig } from "../ghostty/config.ts";
import { terminalConfigStore, useTerminalConfig, useTerminalConfigError } from "../ghostty/config-store.ts";
import { KEYS } from "../ghostty/keys.ts";
import { GROUP_LABEL, type Group, type KeyDef } from "../ghostty/schema.ts";
import {
  HISTORY_LINES,
  lineLoadingLimitStore,
  parseLineLoadingLimit,
  useLineLoadingLimit,
} from "../terminal/line-loading-limit.ts";
import { KeyControl } from "./terminal-control.tsx";
import { ImportExport } from "./terminal-import.tsx";
import { sectionStackClass } from "./row-classes.ts";
import { SettingsToolbar, Subgroup } from "./settings-layout.tsx";

const GROUPS: readonly Group[] = ["font", "cursor", "colors", "spacing", "behavior"];

const PREVIEW: readonly TerminalLine[] = [
  [
    { text: "$ ", color: 2 },
    { text: "bun test", bold: true },
    { text: "  # fi ff ligatures", dim: true },
  ],
  [{ text: "✓ ", color: 2 }, { text: "parse.test.ts" }, { text: "  12 pass", dim: true }],
  [{ text: "✗ ", color: 1 }, { text: "trigger.test.ts" }, { text: "  1 fail", color: 3 }],
  [
    { text: "0 ", color: 0 },
    { text: "1 ", color: 1 },
    { text: "2 ", color: 2 },
    { text: "3 ", color: 3 },
    { text: "4 ", color: 4 },
    { text: "5 ", color: 5 },
    { text: "6 ", color: 6 },
    { text: "7 ", color: 7 },
    { text: "8 ", color: 8 },
    { text: "9 ", color: 9 },
    { text: "10 ", color: 10 },
    { text: "11 ", color: 11 },
    { text: "12 ", color: 12 },
    { text: "13 ", color: 13 },
    { text: "14 ", color: 14 },
    { text: "15", color: 15 },
  ],
  [{ text: "$ ", color: 2 }],
];

function matches(def: KeyDef, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    needle === "" ||
    def.key.includes(needle) ||
    def.label?.toLowerCase().includes(needle) === true ||
    def.description.toLowerCase().includes(needle)
  );
}

function KeyRow({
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

function matchesLineLoadingLimit(query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    needle === "" ||
    "line loading limit".includes(needle) ||
    "lineloading-limit".includes(needle) ||
    "maximum scrollback lines loaded at once per batch when opening a terminal".includes(needle) ||
    "history".includes(needle)
  );
}

function LineLoadingLimitRow() {
  const stored = useLineLoadingLimit();
  const value = String(stored ?? HISTORY_LINES);
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState<string | null>(null);
  useEffect(() => {
    setDraft(value);
    setInvalid(null);
  }, [value]);
  const commit = (): void => {
    if (draft === value) {
      setInvalid(null);
      return;
    }
    const parsed = parseLineLoadingLimit(draft);
    if (!parsed.ok) {
      setInvalid(parsed.reason);
      return;
    }
    setInvalid(null);
    lineLoadingLimitStore.set(parsed.value);
  };
  return (
    <SettingRow
      id="terminal-lineloading-limit"
      className="items-start"
      title={
        <span className="flex flex-wrap items-center gap-2">
          Line loading limit
          <Badge>New terminals</Badge>
          <IconButton
            label="Reset line loading limit"
            icon={<RotateCcw />}
            className={cn("ml-auto", stored === null && "invisible")}
            onClick={() => lineLoadingLimitStore.reset()}
          />
        </span>
      }
      description={
        <>
          Maximum scrollback lines loaded at once per batch when opening a terminal.
          {invalid === null ? null : <span className="block text-destructive">{invalid}</span>}
        </>
      }
      control={
        <span className="relative flex w-full items-center sm:w-56">
          <Input
            aria-label="Line loading limit"
            mono
            spellCheck={false}
            autoComplete="off"
            invalid={invalid !== null}
            value={draft}
            onValueChange={setDraft}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              commit();
            }}
          />
        </span>
      }
    />
  );
}

/** Every Ghostty key the renderer knows, grouped, searchable, with a live preview above. */
export function TerminalSection() {
  const config = useTerminalConfig();
  const storageError = useTerminalConfigError();
  const lineLoadingLimit = useLineLoadingLimit();
  const [query, setQuery] = useState("");
  const shown = KEYS.filter((def) => matches(def, query));
  const showLineLoading = matchesLineLoadingLimit(query);
  return (
    <div className={sectionStackClass}>
      {storageError === null ? null : (
        <Notice tone="error" title="Terminal settings could not be read from this browser's storage">
          Changes are not saved, so the stored terminal settings stay as they are. Reload the page to try again.{" "}
          {asSentence(storageError.message)}
        </Notice>
      )}
      <div className="wterm overflow-hidden rounded-lg border border-border" data-terminal-preview>
        <TerminalPreview
          label="Preview of the terminal with these settings"
          cursor
          lines={PREVIEW}
          className="font-(family-name:--term-font-family) text-(length:--term-font-pixels) leading-(--term-row-height)"
        />
      </div>
      <SettingsToolbar
        name="terminal settings"
        placeholder="keys, e.g. cursor"
        query={query}
        onQuery={setQuery}
        actions={<ImportExport readOnly={storageError !== null} />}
        reset={
          <Button
            size="sm"
            variant="ghost"
            disabled={(config.size === 0 && lineLoadingLimit === null) || storageError !== null}
            onClick={() => {
              void terminalConfigStore.update(() => EMPTY_CONFIG);
              lineLoadingLimitStore.reset();
            }}
          >
            Reset all
          </Button>
        }
      />
      {GROUPS.map((group) => {
        const defs = shown.filter((def) => def.group === group);
        const includeLineLoading = group === "behavior" && showLineLoading;
        if (defs.length === 0 && !includeLineLoading) return null;
        return (
          <Subgroup key={group} id={`terminal-group-${group}`} title={GROUP_LABEL[group]}>
            {defs.map((def) => (
              <Fragment key={def.key}>
                <KeyRow def={def} config={config} readOnly={storageError !== null} />
                {includeLineLoading && def.key === "scrollback-limit" ? <LineLoadingLimitRow /> : null}
              </Fragment>
            ))}
            {includeLineLoading && !defs.some((def) => def.key === "scrollback-limit") ? <LineLoadingLimitRow /> : null}
          </Subgroup>
        );
      })}
      {shown.length === 0 && !showLineLoading ? (
        <p className="text-prose text-muted-foreground">No setting matches “{query}”.</p>
      ) : null}
    </div>
  );
}
