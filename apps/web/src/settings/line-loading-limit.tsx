import { Badge, IconButton, Input, SettingRow, cn } from "@doriface/ui";
import { RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import {
  HISTORY_LINES,
  lineLoadingLimitStore,
  parseLineLoadingLimit,
  useLineLoadingLimit,
} from "../terminal/line-loading-limit.ts";

export function matchesLineLoadingLimit(query: string): boolean {
  const needle = query.trim().toLowerCase();
  return (
    needle === "" ||
    "line loading limit".includes(needle) ||
    "lineloading-limit".includes(needle) ||
    "maximum scrollback lines loaded at once per batch when opening a terminal".includes(needle) ||
    "history".includes(needle)
  );
}

export function LineLoadingLimitRow() {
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
