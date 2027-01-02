import { cn } from "@doriface/ui";
import type { ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { str } from "../props.ts";
import { SliderTrack } from "./slider-track.tsx";
import { sliderSpec, sliderValueText, sliderWidestChars } from "./slider-values.ts";
import { useSliderDrag } from "./use-slider-drag.ts";

export function Slider({ node }: { readonly node: DspNode }): ReactNode {
  const { p } = node;
  const spec = sliderSpec(p);
  const drag = useSliderDrag(node.id, spec, p["value"]);
  const valueText = sliderValueText(drag.shown, spec.range, spec.decimals, spec.format, spec.unit);
  const widthEm = Math.max(sliderWidestChars(spec), 7) * 0.6;
  const label = str(p["label"]) ?? "";
  const labelNode =
    label === "" ? null : (
      <span
        className={cn(
          "sf-slider-label shrink-0 whitespace-nowrap",
          spec.accent ? "font-medium text-foreground" : "text-xs text-muted-foreground",
        )}
      >
        {label}
      </span>
    );

  return (
    <div
      data-id={node.id}
      data-variant={spec.accent ? "accent" : "default"}
      title={spec.reason ?? str(p["title"])}
      className={cn(
        "sf sf-slider flex min-w-0",
        spec.accent ? "flex-col gap-1" : "items-center gap-3",
        spec.range && "range",
        spec.ticks.length > 0 && "ticked",
        spec.disabled && "disabled",
        drag.dragging !== null && "drag",
        spec.disabled && "opacity-45",
      )}
    >
      {spec.accent ? (
        <>
          <div className="flex min-w-0 items-center justify-between gap-3 text-[12.5px]">
            {labelNode}
            <span
              className="sf-slider-value ml-auto shrink-0 whitespace-nowrap tabular-nums text-foreground"
              style={{ minWidth: `${widthEm}em` }}
              aria-hidden="true"
            >
              {valueText}
            </span>
          </div>
          <SliderTrack spec={spec} label={label} drag={drag} />
        </>
      ) : (
        <>
          {labelNode}
          <SliderTrack spec={spec} label={label} drag={drag} />
          <span
            className="sf-slider-value shrink-0 text-right text-xs tabular-nums text-muted-foreground"
            style={{ minWidth: `${widthEm}em` }}
            aria-hidden="true"
          >
            {valueText}
          </span>
        </>
      )}
    </div>
  );
}
