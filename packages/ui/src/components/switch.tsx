import { Switch as BaseSwitch } from "@base-ui/react/switch";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn.ts";

export interface SwitchProps extends Omit<ComponentProps<typeof BaseSwitch.Root>, "className"> {
  readonly className?: string;
}

/**
 * On a coarse pointer the hit area is at least 44 px each way (Apple HIG), centred on the track. It is sized from the
 * padding box an absolute ::after is placed in, so the track's 1 px border cannot take 2 px off it (#1030).
 */
const HIT = "coarse:after:inset-[min(-0.75rem,calc(50%-1.375rem))]";

/** On and off differ by position and fill, never colour alone. */
export function Switch({ className, ...props }: SwitchProps) {
  return (
    <BaseSwitch.Root
      {...props}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-input bg-hover p-0.5 outline-none",
        "transition-colors duration-(--duration-color) data-checked:border-transparent data-checked:bg-brand",
        "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring",
        "data-disabled:border-border data-disabled:bg-muted data-disabled:data-checked:border-transparent data-disabled:data-checked:bg-muted-foreground",
        "after:absolute after:-inset-2",
        HIT,
        className,
      )}
    >
      <BaseSwitch.Thumb
        className={cn(
          "size-3.5 rounded-full bg-muted-foreground transition-[translate,background-color] duration-(--duration-color) ease-out",
          "data-checked:translate-x-4 data-checked:bg-brand-foreground data-disabled:data-checked:bg-muted",
        )}
      />
    </BaseSwitch.Root>
  );
}
