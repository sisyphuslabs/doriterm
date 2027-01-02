import { expect, test } from "bun:test";
import { endPlace, joinedRows, placeOf } from "./repaint-place.ts";

test("the rows of a wrapped line are that line again, blanks at a row's end included (#5540)", () => {
  const read = ["$ echo water the tomatoes", "water the tomatoes", "$ now the  beans and peas", "$"];
  expect(
    joinedRows(["$ echo water", " the", "tomatoes", "water the", "tomatoes", "$ now the", "beans and peas", "$"], read),
  ).toEqual(read);
});

test("the first row may begin inside its line, above the screen", () => {
  expect(joinedRows([" the", "tomatoes", "$"], ["$ echo water the tomatoes", "$"])).toEqual([" the tomatoes", "$"]);
});

test("the last row may end inside its line", () => {
  expect(joinedRows(["$ echo", " wat"], ["$ echo water"])).toEqual(["$ echo wat"]);
});

test("rows that are lines of their own stay so, also where another line spells them out", () => {
  const read = ["one two", "", "one", " two", "three"];
  expect(joinedRows(["one", " two", "three"], read)).toEqual(["one", " two", "three"]);
  expect(joinedRows(["four", "", "five"], read)).toEqual(["four", "", "five"]);
});

test("a first row that also stands earlier in its line begins where the other rows follow (#5540)", () => {
  const read = ["$ echo ab ab cd", "x"];
  expect(endPlace(["ab", "cd", "x"], read)).toEqual({ line: 0, offset: 10 });
  expect(placeOf(["ab", "cd", "x"], [...read, "$ seq", "1"])).toEqual({ line: 0, offset: 10 });
});

test("the same rows as lines of their own further back do not hide the wrapped line", () => {
  const read = ["ab", "cd", "old", "abcd", "$"];
  expect(endPlace(["ab", "cd", "$"], read)).toEqual({ line: 3, offset: 0 });
  expect(placeOf(["ab", "cd", "$"], [...read, "$ seq", "1"])).toEqual({ line: 3, offset: 0 });
});

test("a repaint that is not the end of the read has no end place; a lone prompt stands only at a line's start", () => {
  expect(endPlace(["one", "$"], ["one", "$", "two"])).toBeNull();
  expect(endPlace(["$"], ["mina $"])).toBeNull();
  expect(endPlace(["$"], ["one", "$ ls"])).toEqual({ line: 1, offset: 0 });
});

test("rows whose upper half was drawn over stand at the end, as many lines as they spell out", () => {
  const read = ["one", "NEW", "TOO", "abcd", "$"];
  expect(placeOf(["a", "b", "ab", "cd", "$"], read)).toEqual({ line: 1, offset: 0 });
  expect(placeOf(["a", "b", "c"], ["one", "two"])).toEqual({ line: 2, offset: 0 });
});
