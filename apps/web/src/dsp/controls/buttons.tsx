import { cn } from "@doriface/ui";
import { Children, isValidElement, type ReactNode } from "react";
import type { DspNode } from "../document.ts";
import { nonEmpty, str } from "../props.ts";

export type ButtonsVariant = "joined" | "split" | "toolbar";

const buttonPartKind = (part: ReactNode): string | undefined =>
  isValidElement<{ readonly node?: DspNode }>(part) ? part.props.node?.k : undefined;

export function Buttons({ node, children }: { readonly node: DspNode; readonly children?: ReactNode }): ReactNode {
  const { p } = node;
  const variant: ButtonsVariant =
    p["variant"] === "split" ? "split" : p["variant"] === "toolbar" ? "toolbar" : "joined";
  const small = p["size"] === "sm";
  const label = nonEmpty(p["label"]) ?? nonEmpty(p["aria"]);
  const allPrimary =
    variant === "split" &&
    node.c.length === 2 &&
    node.c.every((child) => (child.k === "menu" ? child.p["trigger"] === "primary" : child.p["variant"] === "primary"));
  const role = variant === "toolbar" ? "toolbar" : "group";

  const className =
    variant === "toolbar"
      ? cn(
          "sf sf-buttons inline-flex min-w-0 shrink-0 items-center gap-1 self-start rounded-[10px] bg-foreground/5 p-[3px]",
          small ? "[&_button]:h-[22px] [&_button]:min-w-[22px]" : "[&_button]:h-[26px] [&_button]:min-w-[26px]",
          "[&_button]:justify-center [&_button]:rounded-md [&_button]:border-0 [&_button]:bg-transparent [&_button]:px-1 [&_button]:text-muted-foreground [&_button]:shadow-none",
          "[&_button]:hover:bg-muted [&_button]:hover:text-foreground",
          "[&_button[aria-pressed='true']]:bg-primary/15 [&_button[aria-pressed='true']]:text-primary",
        )
      : cn(
          "sf sf-buttons inline-flex min-w-0 shrink-0 items-stretch self-start overflow-hidden border",
          allPrimary ? "rounded-full border-primary bg-primary text-primary-foreground" : "rounded-lg border-border",
          small ? "[&_button]:h-[22px] [&_button]:text-xs" : "[&_button]:h-7 [&_button]:text-[12.5px]",
          "[&_button]:rounded-none [&_button]:border-0 [&_button]:shadow-none",
          allPrimary
            ? "[&_button]:bg-transparent [&_button]:text-primary-foreground"
            : "[&_button[aria-pressed='true']]:bg-primary/10 [&_button[data-variant='danger']]:bg-destructive/10",
        );

  const parts = Children.toArray(children);
  const last = parts.length - 1;
  let lastButton = -1;
  for (let index = 0; index < parts.length; index++) {
    const kind = buttonPartKind(parts[index]);
    if (kind === "button" || kind === "menu") lastButton = index;
  }
  const splitSize = small ? "[&>*]:w-[22px]" : "[&>*]:w-7";
  const lastColor = allPrimary
    ? "[&>*]:text-primary-foreground [&>*_button]:text-primary-foreground"
    : "[&>*]:text-muted-foreground [&>*_button]:text-muted-foreground";
  const lastPart = cn(
    splitSize,
    "[&>*]:justify-center [&>*]:px-0",
    lastColor,
    "[&>*_button]:w-full [&>*_button]:justify-center [&>*_button]:px-0",
  );
  const lastDirectButton = cn(
    splitSize,
    allPrimary ? "[&>*]:text-primary-foreground" : "[&>*]:text-muted-foreground",
    "[&>*]:justify-center [&>*]:px-0",
  );

  return (
    <div
      data-id={node.id}
      data-variant={variant}
      data-size={small ? "sm" : "md"}
      role={role}
      aria-label={label}
      title={str(p["title"])}
      className={className}
    >
      {variant === "toolbar"
        ? children
        : parts.map((part, index) => (
            <div
              key={index}
              style={{ display: "contents" }}
              className={cn(
                "[&>.contents]:flex [&>.contents]:items-stretch",
                index !== 0 &&
                  (allPrimary
                    ? "[&>*]:border-l [&>*]:border-primary-foreground/30"
                    : "[&>*]:border-l [&>*]:border-border"),
                variant === "split" && index === last && lastPart,
                variant === "split" && index === lastButton && index !== last && lastDirectButton,
              )}
            >
              {part}
            </div>
          ))}
    </div>
  );
}
