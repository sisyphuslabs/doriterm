import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalBanner } from "./approval-banner.tsx";
import type { ApprovalPrompt } from "./approval-prompt.ts";

const option = (id: string, label: string) => ({ id, label, keys: [id], declines: label === "No", typed: false });
const prompt = (command: string, change?: string): ApprovalPrompt => ({
  agent: "Claude Code",
  kind: "permission",
  asks: "wants to run",
  question: "Do you want to proceed?",
  command,
  body: change ?? "",
  context: [],
  files: change === undefined ? [] : [command],
  multi: false,
  options: [option("1", "Yes"), option("2", "Yes, and don't ask again"), option("3", "No")],
});
/** Which rows can be chosen, as drawn. */
const open = (command: string, change?: string): string[] => {
  const markup = renderToStaticMarkup(<ApprovalBanner prompt={prompt(command, change)} state={{ kind: "waiting" }} />);
  return [...markup.matchAll(/<button[^>]*data-option="(\d)"[^>]*>/g)]
    .filter(([button]) => !/ disabled=""/.test(button))
    .map((match) => match[1] ?? "");
};
const lines = (count: number) => Array.from({ length: count }, (_, index) => `echo step ${index + 1}`).join("\n");

test("a long command starts folded, and only the agent's No can be chosen until it is opened", () => {
  expect(open(lines(30))).toEqual(["3"]);
  expect(open("x".repeat(601))).toEqual(["3"]);
});

test.each([1, 6, 10])("a command of %i lines is shown whole, with every row", (count) => {
  expect(open(lines(count))).toEqual(["1", "2", "3"]);
});

test("a long change to a file starts folded, and only the agent's No can be chosen until it is opened", () => {
  expect(open("notes.md", lines(80))).toEqual(["3"]);
  expect(open("notes.md", "x".repeat(601))).toEqual(["3"]);
});

test("a short change is shown whole, with every row", () => {
  expect(open("notes.md", lines(8))).toEqual(["1", "2", "3"]);
});
