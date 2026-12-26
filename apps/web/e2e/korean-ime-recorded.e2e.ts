import type { Locator, Page } from "@playwright/test";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import {
  type RecordedStep,
  KOREAN_RACE_ORDERS,
  KOREAN_RETURN,
  KOREAN_SPACE_RECORDINGS,
  KOREAN_SPACE_WEBKIT_ORDERS,
} from "./korean-ime-recorded.ts";
import { replay } from "./korean-ime-replay.ts";

test.use({ serviceWorkers: "block" });

// The shell reads one line and prints its bytes in hex, so a space sent twice, a syllable sent twice or a loose jamo shows.
const READ_LINE = "IFS= read -r l; printf '%s' \"$l\" | od -An -tx1 | tr -d ' \\n'; echo :end\r";

async function openReader(page: Page): Promise<Locator> {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  await terminal.getByRole("textbox").focus();
  await page.keyboard.type(READ_LINE);
  return terminal;
}

for (const recording of [
  ...KOREAN_SPACE_RECORDINGS,
  ...KOREAN_SPACE_WEBKIT_ORDERS,
  ...KOREAN_RACE_ORDERS,
  KOREAN_RETURN,
]) {
  test(`${recording.platform}: ${recording.name} reaches the program as typed (#1508)`, async ({ page }) => {
    const terminal = await openReader(page);
    await replay(terminal.getByRole("textbox"), recording.steps);
    const hex = recording.bytes.replaceAll(" ", "").replace(/0d$/, "");
    await expect(terminal).toContainText(new RegExp(`(^|\\s)${hex}:end`), { timeout: 10_000 });
  });
}

// Models of the #3788 boundary, not device recordings. Follow the two orders above for the ending key,
// then the late insertText order from #2640. Here the previous syllable has already reached the program.
function afterPeriod(order: "Chromium" | "WebKit"): RecordedStep[] {
  const steps: RecordedStep[] = [];
  function update(data: string) {
    steps.push(
      { kind: "compositionupdate", data },
      { kind: "edit", inputType: "insertCompositionText", data, composing: true, from: 0, to: 1 },
    );
  }
  function syllable(keys: string, jamo: string, edits: string[], finish = true) {
    for (const [index, data] of edits.entries()) {
      const key = jamo.charAt(index);
      const code = "Key" + keys.charAt(index);
      steps.push({ kind: "keydown", key, code, keyCode: 229, composing: index > 0 });
      if (index === 0) steps.push({ kind: "compositionstart" });
      update(data);
      const ended = finish && index === edits.length - 1;
      if (ended) steps.push({ kind: "compositionend", data });
      steps.push({ kind: "keyup", key, code, keyCode: keys.charCodeAt(index), composing: !ended });
    }
  }
  syllable("QKS", "ㅂㅏㄴ", ["ㅂ", "바", "반"]);
  syllable("RK", "ㄱㅏ", ["ㄱ", "가"]);
  syllable("DNJ", "ㅇㅜㅓ", ["ㅇ", "우", "워"]);
  syllable("DY", "ㅇㅛ", ["ㅇ", "요"], false);
  const period = { key: ".", code: "Period" };
  if (order === "Chromium") {
    steps.push({ kind: "keydown", ...period, keyCode: 229, composing: true });
    update("요.");
    steps.push({ kind: "compositionend", data: "요." });
  } else {
    steps.push({ kind: "compositionend", data: "요" });
    steps.push({ kind: "keydown", ...period, keyCode: 229, composing: false });
    steps.push({ kind: "edit", inputType: "insertText", data: ".", composing: false, from: 0, to: 0 });
  }
  steps.push({ kind: "keyup", ...period, keyCode: 190, composing: false });
  return steps;
}

async function readLine(page: Page, steps: RecordedStep[]): Promise<string> {
  const terminal = await openReader(page);
  await replay(terminal.getByRole("textbox"), steps);
  await page.keyboard.press("Enter");
  const result = terminal.locator(".term-row").filter({ hasText: /^[a-f0-9]+:end/ });
  await expect(result).toBeAttached();
  return Buffer.from((await result.innerText()).split(":").shift() ?? "", "hex").toString();
}

for (const [order, late, expected] of [
  ["Chromium", "요", "반가워요.가"],
  ["WebKit", "요", "반가워요.가"],
  ["WebKit", "나", "반가워요.나가"],
] as const) {
  test(`${order} order: a late ${late} after the period gives ${expected} (#3788)`, async ({ page }) => {
    const line = await readLine(page, [
      ...afterPeriod(order),
      { kind: "keydown", key: "ㄱ", code: "KeyR", keyCode: 229, composing: false },
      { kind: "compositionstart" },
      { kind: "compositionupdate", data: "ㄱ" },
      { kind: "edit", inputType: "insertCompositionText", data: "ㄱ", composing: true, from: 0, to: 0 },
      { kind: "edit", inputType: "insertText", data: late, composing: true, from: 0, to: 1 },
      { kind: "keyup", key: "ㄱ", code: "KeyR", keyCode: 82, composing: true },
      { kind: "keydown", key: "ㅏ", code: "KeyK", keyCode: 229, composing: true },
      { kind: "compositionupdate", data: "가" },
      { kind: "edit", inputType: "insertCompositionText", data: "가", composing: true, from: 0, to: 1 },
      { kind: "compositionend", data: "가" },
      { kind: "keyup", key: "ㅏ", code: "KeyK", keyCode: 75, composing: false },
    ]);
    expect(line).toBe(expected);
  });
}

test("a new composition, paste and dead key after a period all reach the terminal (#3788)", async ({ page }) => {
  const steps = afterPeriod("Chromium");
  for (const data of ["요", "かな", "你好"]) {
    steps.push(
      { kind: "compositionstart" },
      { kind: "compositionupdate", data },
      { kind: "edit", inputType: "insertCompositionText", data, composing: true, from: 0, to: 0 },
      { kind: "compositionend", data },
    );
  }
  steps.push(
    { kind: "edit", inputType: "insertFromPaste", data: "요", composing: false, from: 0, to: 0 },
    { kind: "keydown", key: "Dead", code: "Quote", keyCode: 222, composing: false },
    { kind: "keyup", key: "Dead", code: "Quote", keyCode: 222, composing: false },
    { kind: "keydown", key: "e", code: "KeyE", keyCode: 229, composing: false },
    { kind: "edit", inputType: "insertText", data: "é", composing: false, from: 0, to: 0 },
    { kind: "keyup", key: "e", code: "KeyE", keyCode: 69, composing: false },
  );
  expect(await readLine(page, steps)).toBe("반가워요.요かな你好요é");
});

test("an input-only paste may repeat the syllable and period verbatim (#3788)", async ({ page }) => {
  const line = await readLine(page, [
    ...afterPeriod("WebKit"),
    { kind: "edit", inputType: "insertFromPaste", data: "요.", composing: false, from: 0, to: 0 },
  ]);
  expect(line).toBe("반가워요.요.");
});

// On macOS the key that commits 안 also opens the preedit for ㄴ. An empty field at that boundary
// cancels the pending initial consonant before Chromium can send its compositionstart (#2734).
test("macOS 2-Set keeps the IME range through a syllable and a space until Return (#2734)", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));
  const terminal = await openReader(page);
  const field = terminal.getByRole("textbox");
  const word = ["안", "녕", "하", "세", "요 ", "반", "갑", "습", "니", "다"];
  await field.evaluate((target, commits) => {
    if (!(target instanceof HTMLTextAreaElement)) throw new Error("Expected the terminal input");
    for (const data of commits) {
      target.dispatchEvent(new KeyboardEvent("keydown", { keyCode: 229, key: "Process", bubbles: true }));
      target.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      target.dispatchEvent(new CompositionEvent("compositionupdate", { data, bubbles: true }));
      target.setRangeText(data, target.selectionStart, target.selectionEnd, "end");
      target.dispatchEvent(
        new InputEvent("input", { data, inputType: "insertCompositionText", isComposing: true, bubbles: true }),
      );
      target.dispatchEvent(new CompositionEvent("compositionend", { data, bubbles: true }));
      target.dispatchEvent(new KeyboardEvent("keyup", { key: "Process", bubbles: true }));
      if (!target.value.endsWith(data)) throw new Error("IME range lost before the next initial consonant");
    }
  }, word);
  await page.keyboard.press("Enter");
  await expect(field).toHaveValue("");
  await expect(terminal).toContainText(Buffer.from(word.join("")).toString("hex") + ":end");
});
