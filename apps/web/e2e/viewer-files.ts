import type { Locator, Page } from "@playwright/test";
import { crc32, deflateSync } from "node:zlib";
import { expect } from "./fixtures.ts";
import { commandModifier } from "./platform-keys.ts";

const pdfText = (lines: readonly string[]): string =>
  lines.map((line, at) => `BT /F1 ${at === 0 ? 20 : 11} Tf 48 ${740 - at * 22} Td (${line}) Tj ET`).join("\n");

/** "Release spec v2" as a PDF of `count` letter pages: the first holds the spec, the rest an appendix each. */
export function specPdf(count: number): Buffer {
  const body = Array.from({ length: 12 }, (_, at) => `Section ${at + 1}: the deploy waits for an approval.`);
  const streams = Array.from({ length: count }, (_, at) =>
    at === 0 ? pdfText(["Release spec v2", ...body]) : pdfText(["Appendix", "Rollback steps for build-box."]),
  );
  const pageIds = streams.map((_, at) => 3 + at);
  const font = 3 + count * 2;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${count} >>`,
    ...streams.map(
      (_, at) =>
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${3 + count + at} 0 R >>`,
    ),
    ...streams.map((stream) => `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const chunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, crc]);
};

/** A `width` x `height` RGB PNG, teal to blue across: mockup 05's hero.png. */
export function heroPng(width: number, height: number): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) {
    const t = x / (width - 1);
    row.set([Math.round(32 + 22 * t), Math.round(168 - 80 * t), Math.round(150 + 50 * t)], 1 + x * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    signature,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Cmd/Ctrl+clicks column `col` of the last terminal row matching `text`, as a person opens a printed path. */
export async function ctrlClickRow(page: Page, terminal: Locator, text: RegExp, col: number): Promise<void> {
  const row = terminal.locator(".term-row:not(.term-scrollback-row)").filter({ hasText: text }).last();
  await expect(row).toBeVisible({ timeout: 15_000 });
  const box = await row.boundingBox();
  const cell = await terminal.evaluate((element) =>
    parseFloat(getComputedStyle(element).getPropertyValue("--term-cell-width")),
  );
  if (box === null) throw new Error("the row has no box");
  const mod = (await commandModifier(page)) === "super" ? "Meta" : "Control";
  await page.keyboard.down(mod);
  await page.mouse.click(box.x + (col + 0.5) * cell, box.y + box.height / 2);
  await page.keyboard.up(mod);
}
