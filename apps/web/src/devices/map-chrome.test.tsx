import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MapStats } from "./map-chrome.tsx";

const statsLine = (terminals: number): string =>
  renderToStaticMarkup(<MapStats reachable={7} machines={7} terminals={terminals} sealed={6} direct={0} />)
    .replaceAll(/<[^>]*>/g, " ")
    .replaceAll(/\s+/g, " ");

test("the stats line counts one terminal in the singular and more in the plural, as the status bar does (#3537)", () => {
  expect(statsLine(1)).toContain(" 1 terminal ");
  expect(statsLine(1)).not.toContain("terminals");
  expect(statsLine(2)).toContain(" 2 terminals ");
  expect(statsLine(0)).toContain(" 0 terminals ");
});
