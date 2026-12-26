import { expect, test } from "bun:test";

import noFlakeMasking from "../../.github/scripts/oxlint/no-flake-masking.ts";
import noModuleMock from "../../.github/scripts/oxlint/no-module-mock.ts";

const identifier = (name: string) => ({ type: "Identifier", name });

test("a missing callee or receiver does not hide a later timeout", () => {
  const reports: string[] = [];
  const rule = noFlakeMasking.create({ report: ({ messageId }) => reports.push(messageId) });
  rule.CallExpression({ type: "CallExpression" });
  rule.CallExpression({ type: "CallExpression", callee: { type: "MemberExpression" } });
  rule.CallExpression({
    type: "CallExpression",
    callee: identifier("test"),
    arguments: [{ type: "Literal" }, { type: "ArrowFunctionExpression" }, { type: "Literal", value: 1000 }],
  });
  expect(reports).toEqual(["timeout"]);
});

test("a partial wrapper or member does not hide a later module replacement", () => {
  const reports: string[] = [];
  const rule = noModuleMock.create({ report: ({ messageId }) => reports.push(messageId) });
  rule.CallExpression({ type: "CallExpression" });
  rule.CallExpression({ type: "CallExpression", callee: { type: "TSAsExpression" } });
  for (const object of [undefined, { type: "MemberExpression" }, { type: "AwaitExpression" }, identifier("jest")]) {
    rule.CallExpression({
      type: "CallExpression",
      callee: { type: "MemberExpression", object, property: identifier("mock") },
    });
  }
  rule["Program:exit"]();
  expect(reports).toEqual(["module"]);
});
