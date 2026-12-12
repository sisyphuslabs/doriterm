import { expect, test } from "bun:test";
import { applyFrameMessage } from "./frame-message.ts";

const root = (): Pick<HTMLElement, "dataset"> => ({ dataset: {} as DOMStringMap });

test("the landing's pinned theme maps to the app's preset, and system lets the mockup follow the page", () => {
  const html = root();
  applyFrameMessage(html, { theme: "dark" });
  expect(html.dataset["theme"]).toBe("night");
  applyFrameMessage(html, { theme: null });
  expect(html.dataset["theme"]).toBeUndefined();
});
