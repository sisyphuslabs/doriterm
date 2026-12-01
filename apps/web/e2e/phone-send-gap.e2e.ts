import type { Page } from "@playwright/test";
import { join } from "node:path";
import { expect, test } from "./fixtures.ts";
import { atRest } from "./at-rest.ts";
import { CARD_ROW, key, openPhoneTerminal, PHONE, seedKeyBar } from "./phone-key-bar.ts";

// The input card's toggle is a key a person places (#3292): these specs open the card, so their bar carries it.
test.beforeEach(async ({ page }) => seedKeyBar(page, CARD_ROW));

// No clipboard permissions here: WebKit refuses them, and this spec has to run there too (iOS is the phone it guards).
test.use({ serviceWorkers: "block", ...PHONE });

/** Where CAPTURE=1 writes the phone-width shots of the field and Send, one per state, theme and engine. */
const OUT = join(import.meta.dirname, "../../../docs/design/app");

const field = (page: Page) => page.getByLabel("Type into the terminal");

const pill = (page: Page) => page.getByRole("group", { name: "Input card", exact: true }).locator("div").nth(1);

/**
 * The slim card holds the mic and Send inline at the end of the field's line: the space between the mic and Send, how
 * far Send's bottom sits from the field's (it rides the last line as the field grows), and Send's size, in CSS px.
 */
async function measure(
  page: Page,
): Promise<{ micGap: number; lift: number; send: { width: number; height: number }; field: number }> {
  await atRest(page);
  const [box, send, mic] = await Promise.all([
    field(page).boundingBox(),
    key(page, "Send").boundingBox(),
    page
      .getByRole("group", { name: "Input card", exact: true })
      .getByRole("button", { name: /^Dictat/ })
      .boundingBox(),
  ]);
  if (box === null || send === null || mic === null) throw new Error("the field, the mic or Send is not laid out");
  return {
    micGap: Math.round(send.x - (mic.x + mic.width)),
    lift: Math.round(box.y + box.height - (send.y + send.height)),
    send: { width: send.width, height: send.height },
    field: box.height,
  };
}

for (const theme of ["day", "night"] as const) {
  test(`Send keeps the phone chrome's 0.5rem gap from the mic, idle and grown, in the ${theme} theme (#1506)`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme === "day" ? "light" : "dark" });
    await page.addInitScript((chosen) => {
      localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
    }, theme);
    const terminal = await openPhoneTerminal(page);
    await key(page, "Type in a field").click();
    await atRest(page);
    await terminal.click();
    await expect(field(page)).toBeVisible();
    await expect.poll(async () => (await field(page).boundingBox())?.height).toBe(44);
    const idle = await measure(page);
    // 0.5rem: what the phone chrome leaves between two pressable controls. Asserted as that exact number, so a tighter or
    // a looser pair, or a shrunk button, fails here.
    expect(idle.micGap).toBe(8);
    expect(idle.lift).toBe(0);
    expect(idle.send).toEqual({ width: 44, height: 44 });
    const shot = async (state: string): Promise<void> => {
      if (process.env["CAPTURE"] !== "1") return;
      await page.screenshot({
        path: join(OUT, `phone-send-gap-${state}-390-${theme}-${info.project.name}.png`),
      });
    };
    await shot("idle");

    await field(page).click();
    await expect(field(page)).toBeFocused();
    // Focused, the ring is drawn inside the pill, so it never reaches past the card's edge (#1516).
    const [ringed, card] = await Promise.all([
      pill(page).evaluate((el) => {
        const style = getComputedStyle(el);
        return style.outlineStyle === "none" ? 0 : parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
      }),
      pill(page).boundingBox(),
    ]);
    expect(ringed).toBeLessThanOrEqual(0);
    expect(card?.height).toBe(44);
    await shot("idle-focused");
    await page.keyboard.type("echo one two three four five six seven eight nine ten eleven twelve thirteen");
    await expect.poll(async () => (await field(page).boundingBox())?.height ?? 0).toBeGreaterThan(44);
    const grown = await measure(page);
    expect(grown.micGap).toBe(8);
    expect(grown.lift).toBe(0);
    expect(grown.send).toEqual({ width: 44, height: 44 });
    await shot("grown");
    info.annotations.push({
      type: "send-gap",
      description: JSON.stringify({ theme, idle, grown }),
    });
  });
}
