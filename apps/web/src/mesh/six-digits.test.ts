import { expect, test } from "bun:test";
import { sixDigits, wrongDigitsText } from "./six-digits.ts";

test.each(["482913", "482 913", "482-913", " 482 913 "])("%p is the same answer", (typed) => {
  expect(sixDigits(typed)).toBe("482 913");
});

test.each(["", "48291", "4829134", "48291a", "٤٨٢٩١٣"])("%p is no answer yet", (typed) => {
  expect(sixDigits(typed)).toBeUndefined();
});

test("a wrong answer says how many tries are left, and the third that it is over", () => {
  expect(wrongDigitsText(2)).toContain("2 tries left");
  expect(wrongDigitsText(1)).toContain("One try left");
  expect(wrongDigitsText(0)).toContain("has ended");
});
