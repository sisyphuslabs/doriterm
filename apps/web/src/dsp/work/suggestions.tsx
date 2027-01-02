import { cn } from "@doriface/ui";
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { Glyph } from "../icons.tsx";
import { useSurface } from "../interaction.tsx";
import {
  type SuggestionVariant,
  type SuggestionItem,
  suggestionVariant,
  parseSuggestionItems,
  suggestionKeycaps,
} from "./suggestion-items.ts";

type CssStyle = CSSProperties & Partial<Record<`--${string}`, string>>;

function SuggestionRow({
  item,
  variant,
  onActivate,
}: {
  readonly item: SuggestionItem;
  readonly variant: SuggestionVariant;
  readonly onActivate: (item: SuggestionItem) => void;
}): ReactNode {
  const style: CssStyle = { "--i": String(Math.min(item.index, 12)) };
  const icon = item.icon ?? (variant === "cards" ? undefined : variant === "rows" ? "chev-r" : "sparkles");
  const keys = variant === "rows" ? suggestionKeycaps(item.keys, item.index) : [];
  const activate = (event: ReactMouseEvent<HTMLDivElement>): void => {
    event.stopPropagation();
    onActivate(item);
  };
  if (variant === "cards") {
    return (
      <div
        role="listitem"
        data-item={item.id}
        style={style}
        onClick={activate}
        className="sf-sug flex min-w-0 cursor-pointer items-start gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-foreground shadow-sm transition duration-150 hover:-translate-y-px hover:border-primary/50 hover:shadow-md active:translate-y-0 active:scale-[0.99] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
      >
        {icon === undefined ? null : (
          <span className="sf-sug-ic mt-0.5 inline-grid size-3.5 shrink-0 place-items-center text-primary">
            <Glyph name={icon} size={14} />
          </span>
        )}
        <span className="sf-sug-body flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="sf-sug-text line-clamp-2 text-[13px] font-medium leading-snug">{item.text}</span>
          {item.detail === undefined ? null : (
            <span className="sf-sug-detail line-clamp-2 text-xs leading-snug text-muted-foreground">{item.detail}</span>
          )}
        </span>
      </div>
    );
  }
  if (variant === "rows") {
    return (
      <div
        role="listitem"
        data-item={item.id}
        style={style}
        onClick={activate}
        className="sf-sug flex min-h-[30px] min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-[13px] text-foreground transition-colors duration-150 hover:bg-muted motion-reduce:transition-none"
      >
        <span className="sf-sug-ic inline-grid size-3.5 shrink-0 place-items-center text-muted-foreground">
          <Glyph name={icon ?? "chev-r"} size={14} />
        </span>
        <span className="sf-sug-body flex min-w-0 flex-1 items-baseline gap-2">
          <span className="sf-sug-text min-w-0 truncate">{item.text}</span>
          {item.detail === undefined ? null : (
            <span className="sf-sug-detail min-w-0 flex-1 truncate text-xs text-muted-foreground">{item.detail}</span>
          )}
        </span>
        {keys.length === 0 ? null : (
          <span className="sf-sug-keys kbds ml-auto inline-flex shrink-0 gap-1" aria-hidden="true">
            {keys.map((key, keyIndex) => (
              <kbd
                key={keyIndex}
                className="kbd inline-grid h-[18px] min-w-[18px] place-items-center rounded-md border border-b-[1.5px] border-border bg-muted px-1 text-[11px] font-medium tabular-nums text-muted-foreground"
              >
                {key}
              </kbd>
            ))}
          </span>
        )}
      </div>
    );
  }
  return (
    <div
      role="listitem"
      data-item={item.id}
      style={style}
      title={item.detail}
      onClick={activate}
      className="sf-sug inline-flex h-7 max-w-full min-w-0 cursor-pointer items-center gap-2 rounded-full bg-muted px-3 pl-2.5 text-[13px] text-foreground transition-colors duration-150 hover:bg-muted-foreground/15 active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100"
    >
      <span className="sf-sug-ic inline-grid size-3.5 shrink-0 place-items-center text-primary">
        <Glyph name={icon ?? "sparkles"} size={14} />
      </span>
      <span className="sf-sug-body flex min-w-0 flex-1 items-center">
        <span className="sf-sug-text min-w-0 truncate">{item.text}</span>
      </span>
    </div>
  );
}

export function Suggestions({ node }: { readonly node: DspNode }): ReactNode {
  const surface = useSurface();
  const { p } = node;
  const variant = suggestionVariant(p["variant"]);
  const items = parseSuggestionItems(p["items"]);
  if (items.length === 0) return null;
  const activate = (item: SuggestionItem): void => {
    surface?.send({ ev: "activate", id: node.id, item: item.id });
  };
  return (
    <div
      role="list"
      data-id={node.id}
      data-variant={variant}
      className={cn(
        "sf sf-suggestions min-w-0",
        variant === "chips" && "flex flex-wrap gap-1.5",
        variant === "rows" && "flex flex-col gap-px",
        variant === "cards" && "grid grid-cols-2 gap-2",
      )}
    >
      {items.map((item) => (
        <SuggestionRow key={`${item.index}-${item.id}`} item={item} variant={variant} onActivate={activate} />
      ))}
    </div>
  );
}
