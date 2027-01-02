import { Fragment, type ReactNode } from "react";
import { Glyph } from "../icons.tsx";
import { useSurfacePreedit } from "../interaction.tsx";
import { clampOffset } from "../input/input-props.ts";
import { markSelectLabel } from "./select-options.ts";

export function MarkedSelectText({ text, query }: { readonly text: string; readonly query: string }): ReactNode {
  const parts = markSelectLabel(text, query);
  return parts.map((part, index) =>
    part.hit ? (
      <mark key={index} className="sf-mark rounded-sm bg-primary/20 text-inherit">
        {part.text}
      </mark>
    ) : (
      <Fragment key={index}>{part.text}</Fragment>
    ),
  );
}

export function SelectSearchLine({
  query,
  cursor,
  count,
  placeholder,
}: {
  readonly query: string;
  readonly cursor: number;
  readonly count: string | undefined;
  readonly placeholder: string;
}): ReactNode {
  const at = clampOffset(cursor, query);
  const preedit = useSurfacePreedit();
  const caret = (
    <span className="relative inline-block h-[1.05em] w-0 align-middle" aria-hidden="true">
      <span className="absolute inset-y-0 -left-px w-0.5 rounded-full bg-primary motion-safe:animate-pulse" />
    </span>
  );
  return (
    <>
      <span className="sf-select-find-ic inline-flex shrink-0 items-center text-muted-foreground" aria-hidden="true">
        <Glyph name="search" size={14} />
      </span>
      <span className="sf-select-field flex min-w-0 flex-1 items-center overflow-hidden whitespace-pre">
        {query === "" && preedit === "" ? (
          <>
            {caret}
            <span className="sf-select-ph truncate text-muted-foreground">{placeholder}</span>
          </>
        ) : (
          <>
            {at > 0 ? <span className="sf-select-q">{query.slice(0, at)}</span> : null}
            {preedit !== "" ? (
              <span data-dsp-preedit="" className="bg-muted text-foreground underline decoration-1 underline-offset-2">
                {preedit}
              </span>
            ) : (
              caret
            )}
            {at < query.length ? <span className="sf-select-q">{query.slice(at)}</span> : null}
          </>
        )}
      </span>
      {count === undefined ? null : (
        <span className="sf-select-count shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
          {count}
        </span>
      )}
    </>
  );
}
