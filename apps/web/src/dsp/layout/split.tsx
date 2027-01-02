import { cn } from "@doriface/ui";
import { Fragment, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { num, str } from "../props.ts";
import { clips, commonStyle } from "./box.ts";
import { type SplitDir, type SplitVariant, extentCss, normalizeSizes } from "./sizes.ts";
import { SplitHandle } from "./split-handle.tsx";
import { useSplitDrag } from "./use-split-drag.ts";

export function Split({ node, panes }: { readonly node: DspNode; readonly panes: readonly ReactNode[] }): ReactNode {
  const { p } = node;
  const variant: SplitVariant = p["variant"] === "gutter" || p["variant"] === "tiles" ? p["variant"] : "hairline";
  const dir: SplitDir = p["dir"] === "col" ? "col" : "row";
  const count = panes.length;
  const identity = str(p["key"]) ?? node.id;
  const initial = normalizeSizes(p["sizes"], count);
  const grow = num(p["grow"]) ?? 0;
  const minProp = p["min"];
  const paneMins = Array.from({ length: count }, (_, index) =>
    extentCss(Array.isArray(minProp) ? minProp[index] : minProp),
  );
  const height = extentCss(p["h"]) ?? (dir === "col" ? extentCss("12lines") : undefined);
  const active = num(p["active"]);
  const activeHandle = active !== undefined && Number.isInteger(active) ? active : undefined;
  const { shares, held, boxRef, handles } = useSplitDrag({ id: node.id, identity, initial, count, dir, minProp });

  return (
    <div
      className={cn("sf-split flex min-w-0 flex-col", held !== null && "held", clips(p) && "overflow-hidden")}
      style={commonStyle(p)}
      data-id={node.id}
      data-variant={variant}
      data-dir={dir}
      title={str(p["title"])}
      aria-label={str(p["aria"])}
      data-role={str(p["role"])}
      data-mark={str(p["mark"])}
      data-href={str(p["href"])}
      data-tone={str(p["tone"])}
    >
      <div
        ref={boxRef}
        className={cn(
          "flex min-h-0 min-w-0",
          dir === "row" ? "flex-row" : "flex-col",
          grow > 0 && height === undefined && "flex-1",
          variant === "hairline" && "overflow-hidden rounded-lg border border-border bg-card",
        )}
        style={height === undefined ? undefined : { height }}
      >
        {panes.map((pane, at) => {
          return (
            <Fragment key={at}>
              <div
                className={cn(
                  "flex min-h-0 min-w-0 flex-col",
                  variant !== "hairline" && "rounded-lg border border-border bg-card",
                )}
                style={{
                  flexGrow: shares[at] ?? 0,
                  flexBasis: 0,
                  minWidth: dir === "row" ? paneMins[at] : undefined,
                  minHeight: dir === "col" ? paneMins[at] : undefined,
                }}
              >
                <div className="min-h-0 min-w-0 flex-auto overflow-auto px-3 py-2.5">{pane}</div>
              </div>
              {at < count - 1 ? (
                <SplitHandle
                  at={at}
                  dir={dir}
                  variant={variant}
                  held={held === at || activeHandle === at}
                  shares={[shares[at] ?? 0, shares[at + 1] ?? 0]}
                  handles={handles}
                />
              ) : null}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
