import type { ReactElement } from "react";

/**
 * The sidebar titlebar's set: the sidebar toggle, the app icon and Command palette, drawn as one. The toggle stays with
 * the shell so it keeps its place with the sidebar hidden (#415); it takes its look from here like the other two.
 *
 * The 85% tint goes on the whole icon, not on each stroke, so lines that cross (the toggle's divider) are no brighter
 * than the rest and both icons draw one even weight.
 */
export const BRAND_BUTTON = "text-foreground [&_svg]:opacity-85 hover:[&_svg]:opacity-100";

export function BrandLogo(): ReactElement {
  return <img src="/icon.svg" alt="" className="size-4 shrink-0" />;
}
