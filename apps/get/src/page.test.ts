import { expect, test } from "bun:test";
import { downloadPage, platformOf } from "./page.ts";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";
const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36";

test("a phone is no desktop platform, so it gets no download button", () => {
  expect([platformOf(IPHONE), platformOf(ANDROID), platformOf(MAC)]).toEqual([null, null, "mac"]);
  expect(downloadPage("https://get.doriterm.com", "0.1.17", IPHONE)).not.toContain('class="btn"');
});

test("a known system gets one button to its first build, and every file stays listed", () => {
  const html = downloadPage("https://get.doriterm.com", "0.1.17", MAC);
  expect(html).toContain('<a class="btn" href="/dl/mac-arm64.dmg">Download for macOS</a>');
  expect(html.match(/class="btn"/g)?.length).toBe(1);
  for (const key of ["mac-x64.dmg", "win-arm64.exe", "linux-arm64.deb", "SHA256SUMS.txt", "web.zip"])
    expect(html).toContain(`/dl/${key}`);
  expect(html).toContain("<code>doriface-host pair</code>");
});
