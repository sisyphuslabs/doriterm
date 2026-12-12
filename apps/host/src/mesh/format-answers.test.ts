import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FORMATS_FILE, FormatAnswers } from "./format-answers.ts";

const fileIn = (logs: string[] = []) => ({
  path: join(mkdtempSync(join(tmpdir(), "dh-formats-")), FORMATS_FILE),
  log: (line: string) => void logs.push(line),
});

describe("FormatAnswers", () => {
  test("keeps what each member said it reads, and its silence as silence", () => {
    const answers = new FormatAnswers();
    answers.record("a", [2, 3]);
    answers.record("b", undefined);
    expect(answers.all()).toEqual([
      { hostId: "a", reads: [2, 3] },
      { hostId: "b", reads: undefined },
    ]);
  });

  test("a later hello replaces the earlier answer, so an upgrade is believed without a restart", () => {
    const answers = new FormatAnswers();
    answers.record("a", [2]);
    answers.record("a", [2, 3]);
    expect(answers.all()).toEqual([{ hostId: "a", reads: [2, 3] }]);
  });
});

describe("answers are dropped when a member leaves the roster", () => {
  test("keep forgets every answer whose member is gone, and keeps the rest", () => {
    const answers = new FormatAnswers();
    answers.record("a", [2, 3]);
    answers.record("gone", [2, 3]);
    answers.keep(new Set(["a"]));
    expect(answers.all().map((answer) => answer.hostId)).toEqual(["a"]);
  });
});

describe("answers kept in the state dir (#3069)", () => {
  test("an answer outlives a restart, and a later one replaces it there too", () => {
    const file = fileIn();
    new FormatAnswers(file).record("a", [2, 3]);
    const restarted = new FormatAnswers(file);
    expect(restarted.all()).toEqual([{ hostId: "a", reads: [2, 3] }]);
    restarted.record("a", undefined);
    expect(new FormatAnswers(file).all()).toEqual([]);
  });

  test("a member dropped from the roster is dropped from the file", () => {
    const file = fileIn();
    const answers = new FormatAnswers(file);
    answers.record("a", [3]);
    answers.record("gone", [3]);
    answers.keep(new Set(["a"]));
    expect(new FormatAnswers(file).all().map((answer) => answer.hostId)).toEqual(["a"]);
  });

  test("a file it cannot read is reported and the answers are asked again", () => {
    const logs: string[] = [];
    const file = fileIn(logs);
    writeFileSync(file.path, "not json");
    expect(new FormatAnswers(file).all()).toEqual([]);
    expect(logs).toHaveLength(1);
  });
});
