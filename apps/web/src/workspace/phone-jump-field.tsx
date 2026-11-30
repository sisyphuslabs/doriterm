import { IconButton, Input } from "@doriface/ui";
import { Command, Search, X } from "lucide-react";
import { useId, useRef } from "react";

export interface PhoneJumpFieldProps {
  readonly query: string;
  readonly onQuery: (query: string) => void;
  /** Opens the command palette, from the field's end while it is empty. */
  readonly onPalette: () => void;
}

/**
 * The phone list's search, in place: what is typed narrows the agents below it, as the desktop sidebar's filter does,
 * with no sheet over the list; its end holds the palette while empty and a clear button once typed in. The text is at least 16 px so iOS does not zoom on focus; Escape clears, then lets go of focus.
 */
export function PhoneJumpField({ query, onQuery, onPalette }: PhoneJumpFieldProps) {
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <search data-jump-field className="relative mx-4 mt-1 mb-3">
      <label htmlFor={id} className="sr-only">
        Jump to a terminal
      </label>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        ref={field}
        id={id}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        placeholder="Jump to a terminal…"
        value={query}
        onChange={(event) => onQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          if (query !== "") onQuery("");
          else field.current?.blur();
        }}
        className="h-11 rounded-full border-transparent bg-selected pr-12 pl-10 text-base [&::-webkit-search-cancel-button]:hidden"
      />
      {query === "" ? (
        <IconButton
          label="Command palette"
          icon={<Command />}
          size="md"
          className="absolute top-1/2 right-0.5 -translate-y-1/2 rounded-full"
          onClick={onPalette}
        />
      ) : (
        <IconButton
          label="Clear search"
          icon={<X />}
          size="md"
          className="absolute top-1/2 right-0.5 -translate-y-1/2 rounded-full"
          onClick={() => {
            onQuery("");
            field.current?.focus();
          }}
        />
      )}
    </search>
  );
}
