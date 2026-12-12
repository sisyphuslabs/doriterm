import { describe, expect, test } from "bun:test";
import { policyShell, rowWithPolicy, shellBudgetMs } from "../src/bunshin/policy-apply.ts";
import { LONG_SHELL_BUDGET_MS } from "../src/bunshin/policy.ts";
import { rawOf, text } from "../src/json.ts";
import { localCore } from "./support/local-core.ts";

const row = { id: "m1", alias: "box", tags: ["old"], os: "linux" };

describe("a machine row shows the policy's alias and tags", () => {
  test("the policy's values replace the row's", () => {
    expect(rowWithPolicy(row, { alias: "renamed", tags: ["gpu"] })).toEqual({
      ...row,
      alias: "renamed",
      tags: ["gpu"],
    });
  });

  test("a policy without them leaves the row's", () => {
    expect(rowWithPolicy(row, { longShellBudgetMs: 5 })).toEqual(row);
  });
});

describe("a shell call under the policy", () => {
  const runOnBox = async (command: string, env: Readonly<Record<string, string>>) => {
    const core = localCore();
    const reply = rawOf(await core.rpc("machine.exec", { line: command, on: "box", env }));
    return Buffer.from(text(reply, "stdout") ?? "", "base64").toString("utf8");
  };

  test("pathAppend follows the machine's own PATH, empty and repeated entries dropped", async () => {
    const shell = policyShell(
      { pathAppend: ["/opt/x y", "/usr/bin", "/opt/z"] },
      { command: 'printf "%s|%s" "$PATH" "${BUNSHIN_ALIAS-unset}"' },
    );

    const said = await runOnBox(shell.command, { ...shell.env, PATH: "/usr/bin::/bin:/usr/bin" });

    expect(said).toBe("/usr/bin:/bin:/opt/x y:/opt/z|unset");
  });

  test("the alias reaches the command as BUNSHIN_ALIAS, over the call's own", async () => {
    const shell = policyShell(
      { alias: "edge-1" },
      { command: 'printf %s "$BUNSHIN_ALIAS"', env: { BUNSHIN_ALIAS: "mine", OTHER: "kept" } },
    );

    expect(shell.env).toEqual({ BUNSHIN_ALIAS: "edge-1", OTHER: "kept" });
    expect(await runOnBox(shell.command, shell.env)).toBe("edge-1");
  });

  test("a PATH the call sets itself replaces the policy's", async () => {
    const shell = policyShell(
      { pathAppend: ["/opt/x"] },
      { command: 'printf %s "$PATH"', env: { PATH: "/only" } },
    );

    expect(shell.command).toBe('printf %s "$PATH"');
    expect(await runOnBox(shell.command, shell.env)).toBe("/only");
  });

  test("glob characters in PATH are kept as they are", async () => {
    const shell = policyShell({ pathAppend: ["/opt/*"] }, { command: 'printf %s "$PATH"' });

    expect(await runOnBox(shell.command, { PATH: "/bin:/b*" })).toBe("/bin:/b*:/opt/*");
  });
});

describe("a shell call's budget", () => {
  test("the call's own timeout wins, then the policy's, then the machine's, then bunshin's", () => {
    const machine = { BUNSHIN_LONG_SHELL_BUDGET_MS: "7000" };

    expect(shellBudgetMs({ longShellBudgetMs: 5000 }, 100, machine)).toBe(100);
    expect(shellBudgetMs({ longShellBudgetMs: 5000 }, undefined, machine)).toBe(5000);
    expect(shellBudgetMs({}, undefined, machine)).toBe(7000);
    expect(shellBudgetMs({})).toBe(LONG_SHELL_BUDGET_MS);
  });

  test("a budget that is not a positive whole number is refused", () => {
    expect(() => shellBudgetMs({}, undefined, { BUNSHIN_LONG_SHELL_BUDGET_MS: "soon" })).toThrow(
      "invalid long-shell budget",
    );
    expect(() => shellBudgetMs({}, 0)).toThrow("invalid long-shell budget");
  });
});
