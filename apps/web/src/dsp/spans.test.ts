import { describe, expect, test } from "bun:test";
import { firstTokenColor, partRole, spanClassNames } from "./spans.tsx";

describe("span tokens", () => {
  test("a look token and a colour token add up, and a colour can be left out", () => {
    expect(spanClassNames("strong success", true)).toBe("font-semibold text-affirmative");
    expect(spanClassNames("strong success", false)).toBe("font-semibold");
  });

  test("an omp theme token reads as the token it maps to", () => {
    expect(spanClassNames("mdHeading", true)).toBe("font-semibold");
    expect(spanClassNames("statusLineCost", true)).toBe("text-affirmative");
  });

  test("an unknown token adds nothing", () => {
    expect(spanClassNames("no-such-token", true)).toBeUndefined();
    expect(spanClassNames(undefined, true)).toBeUndefined();
  });

  test("the first colour token names the colour a palette entry uses", () => {
    expect(firstTokenColor("accent strong")).toBe("var(--primary)");
    expect(firstTokenColor("strong")).toBeUndefined();
  });

  test("a meter part's token picks the first token that has a fill", () => {
    expect(partRole("strong error")).toBe("error");
    expect(partRole("strong")).toBeUndefined();
  });
});
