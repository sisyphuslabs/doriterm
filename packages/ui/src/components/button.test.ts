import { describe, expect, test } from "bun:test";
import { buttonVariants } from "./button.tsx";

describe("buttonVariants", () => {
  // Tailwind v4 compiles `active:scale-[0.97]` to the individual CSS `scale` property rather than `transform`;
  // listing `scale` in `transition-[...]` ensures press feedback eases over --duration-press instead of snapping (#3474).
  test("transitions the CSS scale property when active:scale-* is used", () => {
    const classes = buttonVariants({ variant: "ghost" }).split(/\s+/);
    const hasActiveScale = classes.some((cls) => cls.startsWith("active:scale-"));
    const transition = classes.find((cls) => cls.startsWith("transition-["));
    expect(hasActiveScale).toBe(true);
    expect(transition).toBeDefined();
    expect(transition).toContain("scale");
  });
});
