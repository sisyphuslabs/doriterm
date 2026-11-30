import { expect, openNewTerminal, test } from "./fixtures.ts";
import { BLUE, expectImageBelow, graphics, images, png, RED, show } from "./terminal-images.ts";

test.use({ serviceWorkers: "block" });

test("an agent's virtual Kitty image follows its placeholder cells, not the transmit cursor", async ({ page }) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  const transmit = graphics("a=t,f=100,q=2,i=23", png(RED).toString("base64"));
  const place = "\x1b_Ga=p,U=1,q=2,i=23,p=7,c=2,r=1\x1b\\";
  await show(page, terminal, "stored", transmit + place);
  await expect(images(terminal)).toHaveCount(0);

  const cell = "\u{10eeee}\u0305";
  const row = `\x1b[38;2;0;0;23m\x1b[58:2::0:0:7m${cell}\u0305${cell}\u030d\x1b[0m`;
  await show(page, terminal, "placed", row);
  await expectImageBelow(terminal, "placed", RED);
  await expect(terminal).not.toContainText("\u{10eeee}");

  // A horizontally sliced row needn't start at image column zero. Only the
  // right (blue) half survives in these two cells. Each color is wide
  // enough that the sampled pixel is outside the interpolation boundary.
  const pixels = Buffer.from(Array.from({ length: 40 * 20 }, (_, i) => (i % 40 < 20 ? RED : BLUE)).flat());
  const split = graphics("a=T,U=1,q=2,i=24,f=24,s=40,v=20,c=4,r=1", pixels.toString("base64"));
  const right = `\x1b[38;2;0;0;24m${cell}\u030e${cell}\u0310\x1b[0m`;
  await show(page, terminal, "slice", split + right);
  await expectImageBelow(terminal, "slice", BLUE);
  await show(page, terminal, "erased", "\x1b[2J");
  await expect(images(terminal)).toHaveCount(0);
});

/** pi-tui's own row: the image id in the foreground color, then each cell's row and column diacritics. */
function placeholderRow(id: number, row: number, columns: number): string {
  const marks = [0x0305, 0x030d, 0x030e, 0x0310, 0x0312, 0x033d];
  const cells = Array.from(
    { length: columns },
    (_, column) =>
      `\u{10eeee}${String.fromCodePoint(marks[row] ?? 0x0305)}${String.fromCodePoint(marks[column] ?? 0x0305)}`,
  ).join("");
  return `\x1b[38;2;${(id >>> 16) & 255};${(id >>> 8) & 255};${id & 255}m${cells}\x1b[39m`;
}

test("an omo agent's image (a PNG sent with a=T,U=1, then rows of placeholder cells) is drawn, not its placeholders", async ({
  page,
}) => {
  await page.goto("/");
  const terminal = await openNewTerminal(page);
  // pi-tui's shape (encodeKitty with virtual: true): transmit and display a PNG, then its placeholder rows.
  const id = 0x1a2b3c;
  const sent = graphics(`a=T,f=100,q=2,U=1,c=2,r=1,i=${id}`, png(RED).toString("base64"));
  await show(page, terminal, "omo-image", `${sent}${placeholderRow(id, 0, 2)}`);
  await expectImageBelow(terminal, "omo-image", RED);
  // A taller one spans its rows, and none of its placeholder characters are drawn as text.
  const tall = 0x2b3c4d;
  const rows = `${placeholderRow(tall, 0, 4)}\r\n${placeholderRow(tall, 1, 4)}`;
  await show(
    page,
    terminal,
    "omo-tall",
    `${graphics(`a=T,f=100,q=2,U=1,c=4,r=2,i=${tall}`, png(BLUE).toString("base64"))}${rows}`,
  );
  // Each run of placeholder cells is drawn on its own canvas: the first image's one, and one for each of the tall one's rows.
  await expect.poll(() => images(terminal).count()).toBeGreaterThanOrEqual(3);
  await expect(terminal).not.toContainText("\u{10eeee}");
});
