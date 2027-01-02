import { afterEach, expect, test } from "bun:test";
import { ghosttyWasmUrl } from "@doriface/ghostty-wasm";
import { GhosttyCore } from "@wterm/ghostty";
import { captureScreen, REMEMBERED_CLEAR, replayOf } from "./screen-capture.ts";

const [COLS, ROWS] = [20, 4];

const opened: GhosttyCore[] = [];
afterEach(() => {
  for (const core of opened.splice(0)) core.dispose();
});

async function grid(cols = COLS, rows = ROWS): Promise<GhosttyCore> {
  const core = await GhosttyCore.load({ wasmPath: ghosttyWasmUrl });
  core.init(cols, rows);
  opened.push(core);
  return core;
}

const cells = (core: GhosttyCore): unknown[] =>
  Array.from({ length: core.getRows() * core.getCols() }, (_, at) => {
    const { char, chars, fg, bg, fgRgb, bgRgb, flags, width, underlineStyle, underlineRgb } = core.getCell(
      Math.floor(at / core.getCols()),
      at % core.getCols(),
    );
    return {
      text: chars ?? (char === 0 ? 32 : char),
      fg,
      bg,
      fgRgb,
      bgRgb,
      flags,
      width,
      underlineStyle,
      underlineRgb,
    };
  });

const SAMPLES: readonly (readonly [string, string])[] = [
  ["colors and styles", "\u001b[1;31mred\u001b[0m \u001b[3;4;38;5;200;48;2;1;2;3mtrue\u001b[7mback\u001b[0m\r\nplain"],
  ["underlines", "\u001b[4:3;58;2;9;8;7mcurly\u001b[0m \u001b[21mdouble\u001b[0m \u001b[4:4mdots\u001b[0m"],
  ["blank cells that show a line", "\u001b[4mname:    \u001b[0m\r\n\u001b[9m   \u001b[0m"],
  ["blank cells with a background", "\u001b[44m   \u001b[0m\r\n\r\nend"],
  ["wide and joined characters", "한글 e\u0301 |\r\nab"],
  ["a line that wraps", `${"x".repeat(COLS + 5)}\r\nnext`],
  ["a wide character that did not fit", `${"x".repeat(COLS - 1)}한글`],
  ["a full-screen program", "shell\u001b[?1049h\u001b[H\u001b[7m title \u001b[0m\u001b[4;1Hstatus"],
  ["a cursor left in the middle", "one\r\ntwo\u001b[1;2H"],
  ["more lines than the screen", Array.from({ length: 12 }, (_, line) => `line ${line}`).join("\r\n")],
];

test.each(SAMPLES)("%s: written back, the screen is the same", async (_, output) => {
  const [shown, drawn] = [await grid(), await grid()];
  shown.writeString(output);
  const kept = captureScreen(shown);
  drawn.writeString(replayOf(kept, kept));
  expect(cells(drawn)).toEqual(cells(shown));
  expect(drawn.getCursor()).toMatchObject({ row: shown.getCursor().row, col: shown.getCursor().col });
  expect(captureScreen(drawn).tail).toEqual(kept.tail);
});

test.each([
  [COLS, ROWS + 2],
  [COLS, ROWS - 1],
  [COLS + 10, ROWS],
  [COLS - 12, ROWS],
])(
  "on a terminal of %i by %i every line is there once, in order, with the cursor after the last",
  async (cols, rows) => {
    const shown = await grid();
    shown.writeString(`${Array.from({ length: 6 }, (_, line) => `line ${line}`).join("\r\n")}\r\n${"x".repeat(25)}$`);
    const drawn = await grid(cols, rows);
    const kept = captureScreen(shown);
    drawn.writeString(replayOf(kept, { cols, rows }));
    const again = captureScreen(drawn);
    const text = [...again.tail, again.screen].join("\r\n").trimEnd();
    // A line that runs from the history onto the screen is two in a capture.
    expect(text.replaceAll(/x\r\nx/g, "xx")).toBe([...kept.tail, kept.screen].join("\r\n").trimEnd());
    expect(again.cursor.col).toBe(26 % cols || cols);
  },
);

const cell = (char: string) => ({ char: char.charCodeAt(0), fg: 256, bg: 256, flags: 0, width: 1 });

test("the oldest line of a history cut inside it keeps what is left", () => {
  const rows = ["new", "ine", "d l"];
  const cut = {
    getCols: () => 3,
    getRows: () => 1,
    getCell: () => cell(" "),
    getCursor: () => ({ row: 0, col: 0, visible: true }),
    getScrollbackCount: () => rows.length,
    getScrollbackLineLen: () => 3,
    getScrollbackCell: (offset: number, col: number) => cell(rows[offset]?.[col] ?? " "),
    getScrollbackRowMetadata: (offset: number) => ({ continuesPrevious: offset > 0 }),
  };
  expect(captureScreen(cut as never).tail).toEqual(["d line", "new"]);
});

test("the clear takes the screen, its history and a hidden cursor away", async () => {
  const core = await grid();
  core.writeString(`${SAMPLES[7]?.[1] ?? ""}\u001b[?25l`);
  const other = await grid();
  other.writeString(replayOf(captureScreen(core), { cols: COLS, rows: ROWS }));
  expect(other.getCursor().visible).toBe(false);
  other.writeString(REMEMBERED_CLEAR);
  expect(other.getScrollbackCount()).toBe(0);
  expect(captureScreen(other)).toMatchObject({ tail: [], cursor: { row: 0, col: 0, visible: true } });
  expect(captureScreen(other).screen.trim()).toBe("");
});
