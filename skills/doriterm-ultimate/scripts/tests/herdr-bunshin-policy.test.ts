import { describe, expect, test } from "bun:test";
import { HubTransportError } from "../src/bunshin/errors.ts";
import { parsePolicy, policyError, type DevicePolicy } from "../src/bunshin/policy.ts";

const FP = `SHA256:${"A".repeat(43)}`;

const refusedWith = (value: unknown): unknown => {
  try {
    parsePolicy(value);
    return "accepted";
  } catch (error) {
    return error;
  }
};

describe("device policy validation follows bunshin's hub", () => {
  test("a policy with every field is accepted and kept as given", () => {
    const policy: DevicePolicy = {
      tags: ["gpu", "eu.west:1"],
      alias: "Box_1.a-b",
      pathAppend: ["/opt/tools/bin", "relative dir"],
      longShellBudgetMs: 90_000,
      bridge: {
        enabled: true,
        sources: ["ssh_config", "manual"],
        targets: [{ target: "user@host", enabled: false, hostKeyFp: [FP], home: "/home/u" }],
      },
    };

    expect(policyError(policy)).toBeUndefined();
    expect(parsePolicy(policy)).toEqual(policy);
    expect(parsePolicy({})).toEqual({});
  });

  test.each([
    ["a string", "x"],
    ["null", null],
    ["an array", []],
    ["an unknown field", { tags: [], hostname: "x" }],
  ])("invalid_policy: %s", (_, value) => {
    expect(policyError(value)).toBe("invalid_policy");
  });

  test.each([
    ["a number", 3],
    ["an empty alias", ""],
    ["a leading dot", ".box"],
    ["a space", "my box"],
    ["65 characters", `a${"b".repeat(64)}`],
  ])("invalid_alias: %s", (_, alias) => {
    expect(policyError({ alias })).toBe("invalid_alias");
  });

  test("an alias of 64 characters is accepted", () => {
    expect(policyError({ alias: `a${"b".repeat(63)}` })).toBeUndefined();
  });

  test.each([
    ["not a list", "gpu"],
    ["an upper-case tag", ["GPU"]],
    ["a tag that is not a string", [1]],
    ["129 tags", Array.from({ length: 129 }, (_, index) => `t${index}`)],
  ])("invalid_tags: %s", (_, tags) => {
    expect(policyError({ tags })).toBe("invalid_tags");
  });

  test.each([
    ["an empty entry", [""]],
    ["a NUL byte", ["/bin\u0000x"]],
    ["4097 characters", ["a".repeat(4097)]],
    ["not a list", "/bin"],
  ])("invalid_path_append: %s", (_, pathAppend) => {
    expect(policyError({ pathAppend })).toBe("invalid_path_append");
  });

  test.each([
    ["zero", 0],
    ["a fraction", 1.5],
    ["a negative", -1],
    ["a string", "1000"],
    ["beyond safe integers", 2 ** 53],
  ])("invalid_long_shell_budget: %s", (_, longShellBudgetMs) => {
    expect(policyError({ longShellBudgetMs })).toBe("invalid_long_shell_budget");
  });

  test.each([
    ["not an object", true],
    ["an unknown field", { mode: "x" }],
    ["enabled not a boolean", { enabled: "yes" }],
    ["an unknown source", { sources: ["dns"] }],
    ["a repeated source", { sources: ["manual", "manual"] }],
    ["a repeated target", { targets: [{ target: "h" }, { target: "h" }] }],
    ["a target starting with '-'", { targets: [{ target: "-oProxy" }] }],
    ["a wildcard target", { targets: [{ target: "h*" }] }],
    ["a target with a password", { targets: [{ target: "u:p@h" }] }],
    ["a bad fingerprint", { targets: [{ target: "h", hostKeyFp: ["SHA256:x"] }] }],
    ["a home with a newline", { targets: [{ target: "h", home: "/a\nb" }] }],
    ["a home part over 255 bytes", { targets: [{ target: "h", home: `/${"a".repeat(256)}` }] }],
    [
      "65 targets",
      { targets: Array.from({ length: 65 }, (_, index) => ({ target: `h${index}` })) },
    ],
  ])("invalid_bridge: %s", (_, bridge) => {
    expect(policyError({ bridge })).toBe("invalid_bridge");
  });

  test("a refused policy is bunshin's HubTransportError with the validator's code", () => {
    const refused = refusedWith({ alias: "no spaces allowed" });

    expect(refused).toBeInstanceOf(HubTransportError);
    expect(refused).toMatchObject({
      name: "HubTransportError",
      code: "invalid_alias",
      message: "hub transport error [invalid_alias]: policy request returned 400",
      detail: { error: { code: "invalid_alias", message: "invalid_alias" } },
    });
  });
});
