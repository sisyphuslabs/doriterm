import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { layoutOrbit } from "./map-layout.ts";
import { MapLinks } from "./map-links.tsx";
import type { LinkState, LinkTone } from "./map-model.ts";

const layout = layoutOrbit(
  [
    { id: "relay", route: "relay", name: "build-box" },
    { id: "ssh", route: "ssh", name: "ci-runner" },
  ],
  900,
  "wide",
);

const state = (tone: LinkTone, moving: boolean): LinkState => ({
  tone,
  moving,
  dimmed: false,
  changes: 0,
  terminals: 2,
});

const draw = (relay: LinkState, ssh: LinkState) =>
  renderToStaticMarkup(
    <MapLinks
      layout={layout}
      states={
        new Map([
          ["relay", relay],
          ["ssh", ssh],
        ])
      }
    />,
  );

const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

test("a link through the relay carries a lock mark; a direct link carries none and is drawn as direct", () => {
  const html = draw(state("in-use", true), state("in-use", true));
  expect(count(html, /class="dmap-lock"/g)).toBe(1);
  expect(html).toContain('data-path="direct"');
});

test("an in-use link that moves carries the dash flow; one held still (reduced motion, past the cap) carries none", () => {
  expect(count(draw(state("in-use", true), state("in-use", true)), /class="dmap-flow"/g)).toBe(2);
  const still = draw(state("in-use", false), state("in-use", false));
  expect(count(still, /data-moving/g)).toBe(0);
  expect(count(still, /class="dmap-lock"/g)).toBe(1);
});

test("a link away or standing by does not flow, and its lock takes its tone", () => {
  const html = draw(state("unreachable", false), state("standby", false));
  expect(count(html, /class="dmap-flow"/g)).toBe(0);
  expect(html).toContain('class="dmap-lock" data-tone="unreachable"');
});
