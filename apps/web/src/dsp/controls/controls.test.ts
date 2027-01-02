import { describe, expect, test } from "bun:test";
import {
  clampSlider,
  formatSliderValue,
  parseSliderValue,
  sliderDecimals,
  sliderDefaultStep,
  sliderSpec,
  sliderTickFractions,
  sliderValueText,
  snapSliderValue,
} from "./slider-values.ts";
import {
  groupGlyphName,
  markSelectLabel,
  parseSelectOptions,
  selectActiveValue,
  selectChoosesGroup,
  selectCountLabel,
  selectEmptyText,
  selectGroups,
  selectMatchIndices,
  selectTab,
} from "./select-options.ts";
import { switchWords } from "./switch.tsx";

describe("switchWords", () => {
  test("defaults to Off and On, taking each side from the labels list", () => {
    expect(switchWords(undefined)).toEqual(["Off", "On"]);
    expect(switchWords(["Light", "Dark"])).toEqual(["Light", "Dark"]);
    expect(switchWords(["Only"])).toEqual(["Only", "On"]);
    expect(switchWords([7, "On"])).toEqual(["Off", "On"]);
    expect(switchWords(["", "Dark"])).toEqual(["", "Dark"]);
    expect(switchWords("Off On")).toEqual(["Off", "On"]);
  });
});

describe("sliderDefaultStep", () => {
  test("is a hundredth of the span's order of magnitude", () => {
    expect(sliderDefaultStep(1)).toBe(0.01);
    expect(sliderDefaultStep(10)).toBe(0.1);
    expect(sliderDefaultStep(100)).toBe(1);
    expect(sliderDefaultStep(2000)).toBe(10);
    expect(sliderDefaultStep(10_000)).toBe(100);
    expect(sliderDefaultStep(25)).toBe(0.1);
    expect(sliderDefaultStep(0.5)).toBe(0.001);
    expect(sliderDefaultStep(0.01)).toBe(0.0001);
    expect(sliderDefaultStep(1e-7)).toBe(1e-9);
  });

  test("falls back to one for an empty, negative or non-finite span", () => {
    expect(sliderDefaultStep(0)).toBe(1);
    expect(sliderDefaultStep(-5)).toBe(1);
    expect(sliderDefaultStep(Number.NaN)).toBe(1);
    expect(sliderDefaultStep(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe("sliderDecimals", () => {
  test("counts the decimals a number is written with", () => {
    expect(sliderDecimals(1)).toBe(0);
    expect(sliderDecimals(100)).toBe(0);
    expect(sliderDecimals(0)).toBe(0);
    expect(sliderDecimals(0.1)).toBe(1);
    expect(sliderDecimals(0.01)).toBe(2);
    expect(sliderDecimals(0.001)).toBe(3);
    expect(sliderDecimals(0.05)).toBe(2);
    expect(sliderDecimals(-0.25)).toBe(2);
  });

  test("counts exponent notation and ignores non-finite numbers", () => {
    expect(sliderDecimals(1e-7)).toBe(7);
    expect(sliderDecimals(1.25e-7)).toBe(9);
    expect(sliderDecimals(Number.NaN)).toBe(0);
    expect(sliderDecimals(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("clampSlider", () => {
  test("clamps into min..max and tolerates reversed bounds", () => {
    expect(clampSlider(50, 0, 100)).toBe(50);
    expect(clampSlider(-5, 0, 100)).toBe(0);
    expect(clampSlider(150, 0, 100)).toBe(100);
    expect(clampSlider(5, 10, 0)).toBe(5);
    expect(clampSlider(-5, 10, 0)).toBe(0);
    expect(clampSlider(15, 10, 0)).toBe(10);
  });

  test("treats NaN as the low end and clamps infinities", () => {
    expect(clampSlider(Number.NaN, 0, 100)).toBe(0);
    expect(clampSlider(Number.POSITIVE_INFINITY, 0, 100)).toBe(100);
    expect(clampSlider(Number.NEGATIVE_INFINITY, 0, 100)).toBe(0);
  });
});

describe("snapSliderValue", () => {
  test("clamps and snaps to the nearest step counted from min", () => {
    expect(snapSliderValue(72.4, 0, 100, 1, 0)).toBe(72);
    expect(snapSliderValue(72.6, 0, 100, 1, 0)).toBe(73);
    expect(snapSliderValue(-5, 0, 100, 1, 0)).toBe(0);
    expect(snapSliderValue(150, 0, 100, 1, 0)).toBe(100);
    expect(snapSliderValue(1230, 0, 2000, 50, 0)).toBe(1250);
    expect(snapSliderValue(1275, 0, 2000, 50, 0)).toBe(1300);
  });

  test("rounds to the step's decimals without float noise", () => {
    expect(snapSliderValue(0.6, 0, 1, 0.01, 2)).toBe(0.6);
    expect(snapSliderValue(0.612, 0, 1, 0.01, 2)).toBe(0.61);
    expect(snapSliderValue(0.616, 0, 1, 0.01, 2)).toBe(0.62);
    expect(snapSliderValue(0.999, 0, 1, 0.01, 2)).toBe(1);
    expect(snapSliderValue(0.3, 0, 1, 0.1, 1)).toBe(0.3);
    expect(snapSliderValue(0.3, 0, 1, 0.1, 1)).toBe(0.3);
  });

  test("starts the grid at min, including a fractional min", () => {
    expect(snapSliderValue(0.46, 0.1, 1, 0.1, 1)).toBe(0.5);
    expect(snapSliderValue(-0.7, -1, 1, 0.5, 1)).toBe(-0.5);
    expect(snapSliderValue(0.74, 0.05, 1, 0.1, 2)).toBe(0.75);
  });

  test("only reaches a max that sits on a step unless snapped past it", () => {
    expect(snapSliderValue(99.4, 0, 100, 1, 0)).toBe(99);
    expect(snapSliderValue(100, 0, 10, 6, 0)).toBe(10);
    expect(snapSliderValue(9.9, 0, 10, 3, 0)).toBe(9);
  });

  test("caps decimals at six and avoids negative zero", () => {
    expect(snapSliderValue(1.12345678, 0, 2, 1e-8, 12)).toBe(1.123457);
    expect(snapSliderValue(-0.0001, -1, 1, 0.001, 3)).toBe(0);
  });
});

describe("parseSliderValue", () => {
  test("reads a single number, defaulting to min", () => {
    expect(parseSliderValue(13, 9, 24, 1, 0)).toEqual({ range: false, values: [13, 13] });
    expect(parseSliderValue(undefined, 0, 100, 1, 0)).toEqual({ range: false, values: [0, 0] });
    expect(parseSliderValue("x", 5, 100, 1, 0)).toEqual({ range: false, values: [5, 5] });
    expect(parseSliderValue(72.6, 0, 100, 1, 0)).toEqual({ range: false, values: [73, 73] });
  });

  test("reads a two-element array pair, sorting and snapping it", () => {
    expect(parseSliderValue([1200, 200], 0, 2000, 50, 0)).toEqual({ range: true, values: [200, 1200] });
    expect(parseSliderValue([1200, 199], 0, 2000, 50, 0)).toEqual({ range: true, values: [200, 1200] });
    expect(parseSliderValue([undefined, 800], 0, 1000, 10, 0)).toEqual({ range: true, values: [0, 800] });
    expect(parseSliderValue([1200, undefined], 0, 2000, 50, 0)).toEqual({ range: true, values: [1200, 2000] });
    expect(parseSliderValue([9999, -5], 0, 100, 1, 0)).toEqual({ range: true, values: [0, 100] });
  });

  test("reads a { lo, hi } pair too", () => {
    expect(parseSliderValue({ lo: 1200, hi: 200 }, 0, 2000, 50, 0)).toEqual({ range: true, values: [200, 1200] });
    expect(parseSliderValue({ hi: 800 }, 0, 1000, 10, 0)).toEqual({ range: true, values: [0, 800] });
  });

  test("keeps a single-element or empty array as a single value", () => {
    expect(parseSliderValue([500], 0, 100, 1, 0)).toEqual({ range: false, values: [0, 0] });
    expect(parseSliderValue([], 0, 100, 1, 0)).toEqual({ range: false, values: [0, 0] });
    expect(parseSliderValue({ key: "x" }, 0, 100, 1, 0)).toEqual({ range: false, values: [0, 0] });
  });
});

describe("formatSliderValue", () => {
  test("number: the value with the step's decimals, then unit", () => {
    expect(formatSliderValue(0.6, 1, "number", "")).toBe("0.6");
    expect(formatSliderValue(0.6, 2, "number", "")).toBe("0.60");
    expect(formatSliderValue(72, 0, "number", "%")).toBe("72%");
    expect(formatSliderValue(13, 0, "number", "px")).toBe("13 px");
    expect(formatSliderValue(13, 1, "number", "°")).toBe("13.0°");
    expect(formatSliderValue(200, 0, "number", "ms")).toBe("200 ms");
    expect(formatSliderValue(2, 0, "number", "×")).toBe("2×");
    expect(formatSliderValue(2, 0, "number", "x")).toBe("2x");
    expect(formatSliderValue(2, 0, "number", "‰")).toBe("2‰");
    expect(formatSliderValue(2, 0, "number", '"')).toBe('2"');
  });

  test("number: strips a negative zero", () => {
    expect(formatSliderValue(-0.0001, 2, "number", "")).toBe("0.00");
    expect(formatSliderValue(-0.0001, 2, "number", "px")).toBe("0.00 px");
  });

  test("percent: a fraction as a percentage", () => {
    expect(formatSliderValue(0.9, 2, "percent", "")).toBe("90%");
    expect(formatSliderValue(0.72, 2, "percent", "")).toBe("72%");
    expect(formatSliderValue(0.725, 3, "percent", "")).toBe("72.5%");
    expect(formatSliderValue(0.5, 2, "percent", "px")).toBe("50%");
  });

  test("duration: milliseconds as ms, seconds and minutes", () => {
    expect(formatSliderValue(0, 0, "duration", "")).toBe("0");
    expect(formatSliderValue(50, 0, "duration", "")).toBe("50 ms");
    expect(formatSliderValue(200, 0, "duration", "")).toBe("200 ms");
    expect(formatSliderValue(999, 0, "duration", "")).toBe("999 ms");
    expect(formatSliderValue(1200, 0, "duration", "")).toBe("1.2 s");
    expect(formatSliderValue(1500, 0, "duration", "")).toBe("1.5 s");
    expect(formatSliderValue(2000, 0, "duration", "")).toBe("2 s");
    expect(formatSliderValue(90_000, 0, "duration", "")).toBe("1 min 30 s");
    expect(formatSliderValue(120_000, 0, "duration", "")).toBe("2 min");
  });
});

describe("sliderValueText", () => {
  test("shows one value or an en-dash range", () => {
    expect(sliderValueText([72, 72], false, 0, "number", "%")).toBe("72%");
    expect(sliderValueText([200, 1200], true, 0, "duration", "")).toBe("200 ms – 1.2 s");
    expect(sliderValueText([0.25, 0.5], true, 2, "percent", "")).toBe("25% – 50%");
  });
});

describe("sliderTickFractions", () => {
  test("draws no ticks by default, for accent without an explicit step, or for false", () => {
    expect(sliderTickFractions(undefined, 0, 100, 1, false, true)).toEqual([]);
    expect(sliderTickFractions(undefined, 0, 100, 1, true, false)).toEqual([]);
    expect(sliderTickFractions(false, 0, 100, 1, true, true)).toEqual([]);
  });

  test("accent with an explicit step draws every step when there are at most forty", () => {
    const ticks = sliderTickFractions(undefined, 0, 100, 5, true, true);
    expect(ticks).toHaveLength(21);
    expect(ticks[0]).toBe(0);
    expect(ticks[1]).toBeCloseTo(0.05);
    expect(ticks[20]).toBe(1);
    expect(sliderTickFractions(undefined, 0, 100, 30, true, true)).toEqual([0, 0.3, 0.6, 0.9, 1]);
    expect(sliderTickFractions(undefined, 0, 1, 0.01, true, true)).toEqual([]);
  });

  test("true draws every step up to a hundred and always ends at one", () => {
    expect(sliderTickFractions(true, 0, 10, 1, false, false)).toEqual([
      0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1,
    ]);
    expect(sliderTickFractions(true, 0, 10, 4, false, false)).toEqual([0, 0.4, 0.8, 1]);
    expect(sliderTickFractions(true, 0, 100, 0.5, false, false)).toEqual([]);
    expect(sliderTickFractions(true, 0, 100, 1000, false, false)).toEqual([]);
    expect(sliderTickFractions(true, 0, 1, 0.01, false, false)).toHaveLength(101);
  });

  test("a number divides the track into that many equal parts", () => {
    expect(sliderTickFractions(4, 0, 100, 1, false, false)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(sliderTickFractions(1, 0, 100, 1, false, false)).toEqual([0, 1]);
    expect(sliderTickFractions(2.9, 0, 100, 1, false, false)).toEqual([0, 0.5, 1]);
    expect(sliderTickFractions(100, 0, 100, 1, false, false)).toHaveLength(101);
    expect(sliderTickFractions(0, 0, 100, 1, false, false)).toEqual([]);
    expect(sliderTickFractions(-3, 0, 100, 1, false, false)).toEqual([]);
    expect(sliderTickFractions(101, 0, 100, 1, false, false)).toEqual([]);
  });

  test("a list puts one tick at each in-range value, up to a hundred", () => {
    expect(sliderTickFractions([0, 50, 100], 0, 100, 1, false, false)).toEqual([0, 0.5, 1]);
    expect(sliderTickFractions([-5, 50, "x", 150, 100, Number.NaN], 0, 100, 1, false, false)).toEqual([0.5, 1]);
    expect(sliderTickFractions([], 0, 100, 1, false, false)).toEqual([]);
    const many = Array.from({ length: 200 }, (_, index) => index / 2);
    expect(sliderTickFractions(many, 0, 100, 1, false, false)).toHaveLength(100);
  });

  test("an empty span has no ticks", () => {
    expect(sliderTickFractions(true, 5, 5, 1, false, false)).toEqual([]);
    expect(sliderTickFractions(4, 5, 5, 1, true, true)).toEqual([]);
  });
});

describe("sliderSpec", () => {
  test("fills in the defaults", () => {
    expect(sliderSpec({})).toEqual({
      min: 0,
      max: 100,
      step: 1,
      decimals: 0,
      format: "number",
      unit: "",
      range: false,
      accent: false,
      disabled: false,
      reason: undefined,
      input: false,
      ticks: [],
    });
  });

  test("reads bounds, clamping max up to min and defaulting the step from the span", () => {
    expect(sliderSpec({ min: 10 })).toMatchObject({ min: 10, max: 100, step: 0.1, decimals: 1 });
    expect(sliderSpec({ max: 5 })).toMatchObject({ min: 0, max: 5, step: 0.01, decimals: 2 });
    expect(sliderSpec({ min: 10, max: 5 })).toMatchObject({ min: 10, max: 10, step: 1 });
    expect(sliderSpec({ max: 1 })).toMatchObject({ min: 0, max: 1, step: 0.01, decimals: 2 });
  });

  test("uses an explicit positive step and ignores other step props", () => {
    expect(sliderSpec({ min: 0, max: 2000, step: 50 })).toMatchObject({ step: 50, decimals: 0 });
    expect(sliderSpec({ min: 0, max: 1, step: 0.25 })).toMatchObject({ step: 0.25, decimals: 2 });
    expect(sliderSpec({ step: 0 })).toMatchObject({ step: 1 });
    expect(sliderSpec({ step: -5 })).toMatchObject({ step: 1 });
    expect(sliderSpec({ step: "5" })).toMatchObject({ step: 1 });
  });

  test("counts decimals from the step and min, capped at six", () => {
    expect(sliderSpec({ min: 0.05, max: 1, step: 0.1 })).toMatchObject({ decimals: 2 });
    expect(sliderSpec({ min: 0, max: 1, step: 1e-7 })).toMatchObject({ decimals: 6 });
  });

  test("reads format, units and range pairs", () => {
    expect(sliderSpec({ format: "percent" }).format).toBe("percent");
    expect(sliderSpec({ format: "duration" }).format).toBe("duration");
    expect(sliderSpec({ format: "other" }).format).toBe("number");
    expect(sliderSpec({ unit: " % " }).unit).toBe("%");
    expect(sliderSpec({ unit: " px " }).unit).toBe("px");
    expect(sliderSpec({ value: 50 }).range).toBe(false);
    expect(sliderSpec({ value: [0, 50] }).range).toBe(true);
    expect(sliderSpec({ value: [50] }).range).toBe(false);
    expect(sliderSpec({ value: { lo: 0, hi: 50 } }).range).toBe(true);
  });

  test("reads disabled as a boolean or a non-empty reason", () => {
    expect(sliderSpec({ disabled: true })).toMatchObject({ disabled: true, reason: undefined });
    expect(sliderSpec({ disabled: "Locked" })).toMatchObject({ disabled: true, reason: "Locked" });
    expect(sliderSpec({ disabled: "" })).toMatchObject({ disabled: false, reason: undefined });
    expect(sliderSpec({ disabled: false })).toMatchObject({ disabled: false, reason: undefined });
  });

  test("builds accent step ticks only when a step is given and fits", () => {
    expect(sliderSpec({ variant: "accent", min: 0, max: 100, step: 10 }).ticks).toHaveLength(11);
    expect(sliderSpec({ variant: "accent", min: 0, max: 100 }).ticks).toEqual([]);
    expect(sliderSpec({ variant: "accent", min: 0, max: 100, step: 2 }).ticks).toEqual([]);
    expect(sliderSpec({ variant: "accent", min: 0, max: 100, step: 10, ticks: false }).ticks).toEqual([]);
  });

  test("reads input events", () => {
    expect(sliderSpec({ input: true }).input).toBe(true);
    expect(sliderSpec({}).input).toBe(false);
  });
});

describe("parseSelectOptions", () => {
  test("reads strings as value and label", () => {
    expect(parseSelectOptions(["north", "south"])).toEqual([
      { value: "north", label: "north", detail: undefined, icon: undefined, group: undefined, disabled: false },
      { value: "south", label: "south", detail: undefined, icon: undefined, group: undefined, disabled: false },
    ]);
  });

  test("reads objects, defaulting the label to the value and skipping entries without one", () => {
    const options = parseSelectOptions([
      {
        value: "sonnet",
        label: "Sonnet 4.5",
        detail: "$3",
        icon: "sparkle",
        group: "Anthropic",
        disabled: true,
      },
      { value: "opus", label: "", detail: "", group: "" },
      { label: "no value" },
      { value: 7 },
      null,
      ["nested"],
    ]);
    expect(options).toEqual([
      {
        value: "sonnet",
        label: "Sonnet 4.5",
        detail: "$3",
        icon: "sparkle",
        group: "Anthropic",
        disabled: true,
      },
      {
        value: "opus",
        label: "opus",
        detail: undefined,
        icon: undefined,
        group: undefined,
        disabled: false,
      },
    ]);
  });

  test("treats non-arrays as no options", () => {
    expect(parseSelectOptions(undefined)).toEqual([]);
    expect(parseSelectOptions("north")).toEqual([]);
    expect(parseSelectOptions({ value: "north" })).toEqual([]);
  });
});

describe("selectGroups", () => {
  const options = parseSelectOptions([
    { value: "a", group: "anthropic" },
    { value: "b", group: "openai" },
    { value: "c", group: "anthropic" },
    { value: "d" },
  ]);

  test("lists each group once in the order it first appears, with how many options it holds", () => {
    expect(selectGroups(options, undefined)).toEqual([
      { id: "anthropic", label: "anthropic", count: 2 },
      { id: "openai", label: "openai", count: 1 },
    ]);
  });

  test("names a group by its label when one is given", () => {
    expect(selectGroups(options, { anthropic: "Anthropic", openai: "" }).map((group) => group.label)).toEqual([
      "Anthropic",
      "openai",
    ]);
  });

  test("has no groups when no option names one", () => {
    expect(selectGroups(parseSelectOptions(["north"]), undefined)).toEqual([]);
  });
});

describe("groupGlyphName", () => {
  test("uses the given icon when it has a glyph", () => {
    expect(groupGlyphName("provider:claude-color")).toBe("provider:claude-color");
  });

  test("falls back to the neutral cpu glyph when the name has no glyph, not a blank space", () => {
    expect(groupGlyphName("provider:not-a-real-mark")).toBe("cpu");
  });

  test("falls back to cpu when no icon is given at all", () => {
    expect(groupGlyphName(undefined)).toBe("cpu");
  });
});

describe("selectChoosesGroup", () => {
  test("a phone asks for the provider first, and again once the choice is taken back", () => {
    expect(selectChoosesGroup(true, true, undefined, "")).toBe(true);
    expect(selectChoosesGroup(true, true, "claude", "")).toBe(false);
  });

  test("a typed query shows the matches of every provider at once", () => {
    expect(selectChoosesGroup(true, true, undefined, "son")).toBe(false);
  });

  test("a wider screen, or a list without tabs, never asks first", () => {
    expect(selectChoosesGroup(false, true, undefined, "")).toBe(false);
    expect(selectChoosesGroup(true, false, undefined, "")).toBe(false);
  });
});

describe("selectTab", () => {
  const groups = selectGroups(
    parseSelectOptions([
      { value: "a", group: "anthropic" },
      { value: "b", group: "openai" },
    ]),
    undefined,
  );

  test("starts on the current option's own group", () => {
    expect(selectTab(groups, undefined, "openai", "")).toBe("openai");
  });

  test("keeps the tab the user picked, All included", () => {
    expect(selectTab(groups, "anthropic", "openai", "")).toBe("anthropic");
    expect(selectTab(groups, null, "openai", "")).toBeNull();
  });

  test("shows every group while a query is typed", () => {
    expect(selectTab(groups, "anthropic", "openai", "son")).toBeNull();
  });

  test("falls back to All when the wanted group is gone", () => {
    expect(selectTab(groups, "google", undefined, "")).toBeNull();
    expect(selectTab(groups, undefined, undefined, "")).toBeNull();
  });
});

describe("selectMatchIndices", () => {
  test("marks the first whole-query match case-insensitively, trimming the query", () => {
    expect(selectMatchIndices("Sonnet 4.5", "son")).toEqual([0, 1, 2]);
    expect(selectMatchIndices("Sonnet 4.5", "SONNET")).toEqual([0, 1, 2, 3, 4, 5]);
    expect(selectMatchIndices("Sonnet 4.5", " 4.5 ")).toEqual([7, 8, 9]);
    expect(selectMatchIndices("Opus Sonnet", "son")).toEqual([5, 6, 7]);
  });

  test("marks fuzzy subsequence hits when no whole match exists", () => {
    expect(selectMatchIndices("Sonnet 4.5", "snt")).toEqual([0, 2, 5]);
    expect(selectMatchIndices("Sonnet 4.5", "sn45")).toEqual([0, 2, 7, 9]);
    expect(selectMatchIndices("Sonnet", "tns")).toEqual([]);
    expect(selectMatchIndices("Sonnet", "xyz")).toEqual([]);
  });

  test("returns nothing for an empty query and counts code points, not UTF-16 units", () => {
    expect(selectMatchIndices("Sonnet", "")).toEqual([]);
    expect(selectMatchIndices("Sonnet", "   ")).toEqual([]);
    expect(selectMatchIndices("a😀b", "b")).toEqual([2]);
    expect(selectMatchIndices("a😀b", "😀")).toEqual([1]);
  });
});

describe("markSelectLabel", () => {
  test("splits into plain and hit runs", () => {
    expect(markSelectLabel("Sonnet 4.5", "son")).toEqual([
      { text: "Son", hit: true },
      { text: "net 4.5", hit: false },
    ]);
    expect(markSelectLabel("Sonnet", "net")).toEqual([
      { text: "Son", hit: false },
      { text: "net", hit: true },
    ]);
    expect(markSelectLabel("Sonnet", "nn")).toEqual([
      { text: "So", hit: false },
      { text: "nn", hit: true },
      { text: "et", hit: false },
    ]);
  });

  test("keeps fuzzy hits in separate runs and leaves misses plain", () => {
    expect(markSelectLabel("Sonnet", "snt")).toEqual([
      { text: "S", hit: true },
      { text: "o", hit: false },
      { text: "n", hit: true },
      { text: "ne", hit: false },
      { text: "t", hit: true },
    ]);
    expect(markSelectLabel("Sonnet", "xyz")).toEqual([{ text: "Sonnet", hit: false }]);
    expect(markSelectLabel("Sonnet", "")).toEqual([{ text: "Sonnet", hit: false }]);
  });

  test("handles empty text and code points", () => {
    expect(markSelectLabel("", "x")).toEqual([]);
    expect(markSelectLabel("a😀b", "b")).toEqual([
      { text: "a😀", hit: false },
      { text: "b", hit: true },
    ]);
  });
});

describe("selectActiveValue", () => {
  const options = parseSelectOptions(["a", "b", "c"]);

  test("prefers active when an option has it, else the current value", () => {
    expect(selectActiveValue(options, "b", undefined)).toBe("b");
    expect(selectActiveValue(options, "b", "c")).toBe("c");
    expect(selectActiveValue(options, "b", "z")).toBe("b");
    expect(selectActiveValue(options, undefined, "a")).toBe("a");
  });

  test("falls back to the value when there is no active option", () => {
    expect(selectActiveValue(options, "z", undefined)).toBe("z");
    expect(selectActiveValue(options, undefined, undefined)).toBeUndefined();
    expect(selectActiveValue(options, "b", "a")).toBe("a");
  });
});

describe("selectCountLabel", () => {
  test("reads n of total only for a typed query and a differing valid total", () => {
    expect(selectCountLabel(3, 24, "so")).toBe("3 of 24");
    expect(selectCountLabel(3, 3, "so")).toBe("3");
    expect(selectCountLabel(3, undefined, "so")).toBe("3");
    expect(selectCountLabel(3, 24, "")).toBeUndefined();
    expect(selectCountLabel(0, 24, "zz")).toBe("0 of 24");
  });

  test("truncates a fractional total and ignores invalid totals", () => {
    expect(selectCountLabel(3, 24.9, "so")).toBe("3 of 24");
    expect(selectCountLabel(3, -1, "so")).toBe("3");
    expect(selectCountLabel(3, "24", "so")).toBe("3");
    expect(selectCountLabel(3, Number.NaN, "so")).toBe("3");
  });
});

describe("selectEmptyText", () => {
  test("uses empty, else No matches for a search query, else No options", () => {
    expect(selectEmptyText(undefined, false, "")).toBe("No options");
    expect(selectEmptyText(undefined, true, "")).toBe("No options");
    expect(selectEmptyText(undefined, true, "x")).toBe("No matches");
    expect(selectEmptyText(undefined, false, "x")).toBe("No options");
    expect(selectEmptyText("Nothing found", true, "x")).toBe("Nothing found");
    expect(selectEmptyText("", true, "x")).toBe("No matches");
    expect(selectEmptyText(123, true, "x")).toBe("No matches");
  });
});
