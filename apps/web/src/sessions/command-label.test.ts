import { expect, test } from "bun:test";
import { capped, commandLabel, programOf, stripControls } from "./command-label.ts";

test("control sequences and an OSC payload never reach the label", () => {
  const raw = "printf '\u001b]7501;state=working;msg=dGVycmFmb3Jt\u0007'; \u001b[31mred\u001b[0m done";
  const clean = stripControls(raw);
  expect([...clean].some((char) => char.charCodeAt(0) < 0x20)).toBe(false);
  expect(clean).not.toContain("dGVycmFmb3Jt");
  expect(clean).toContain("red");
  expect(stripControls("printf '\\033]7501;state=working;msg=dGVycmFmb3Jt\\033\\\\'")).not.toContain("dGVycmFmb3Jt");
});

test("a long payload is capped with an ellipsis", () => {
  const label = commandLabel(["sh", "-c", `echo ${"x".repeat(400)}`]);
  expect(label.length).toBeLessThanOrEqual(48);
  expect(label.endsWith("\u2026")).toBe(true);
  expect(capped("short")).toBe("short");
});

test("the program is the first word after a shell or env wrapper", () => {
  expect(programOf(["env", "PS1=$ ", "sh"])).toBe("sh");
  expect(programOf(["/bin/sh", "-c", "terraform plan -out x"])).toBe("terraform");
  expect(programOf(["sh", "-c", "printf '\u001b]7501;msg=abc\u0007'; tail -f log"])).toBe("printf");
  expect(programOf(["/usr/bin/env", "-i", "TERM=x", "bun", "run", "deploy"])).toBe("bun");
  expect(programOf(["omo"])).toBe("omo");
});
