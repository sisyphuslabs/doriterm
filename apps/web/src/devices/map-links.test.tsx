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

const draw = (relay: LinkState, ssh: LinkState, reduced: boolean) =>
  renderToStaticMarkup(
    <MapLinks
      layout={layout}
      states={
        new Map([
          ["relay", relay],
          ["ssh", ssh],
        ])
      }
      reduced={reduced}
    />,
  );

const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

test("a relay link crosses the shell at a lock gate and its packet is sealed there; a direct link tunnels under it", () => {
  const html = draw(state("in-use", true), state("in-use", true), false);
  expect(count(html, /class="dmap-gate"/g)).toBe(1);
  expect(count(html, /class="dmap-tunnel"/g)).toBe(1);
  // Both links carry a packet; only the relay's turns into a capsule, at its gate.
  expect(count(html, /<animateMotion/g)).toBe(2);
  expect(count(html, /class="dmap-capsule"/g)).toBe(1);
  expect(count(html, /class="dmap-gate-flash"/g)).toBe(1);
  expect(html).toContain("ENCRYPTED RELAY");
});

test("under reduced motion nothing moves and the relay's sealed state is drawn still", () => {
  const html = draw(state("in-use", false), state("in-use", false), true);
  expect(count(html, /<animate/g)).toBe(0);
  expect(count(html, /data-moving/g)).toBe(0);
  expect(count(html, /class="dmap-parked"/g)).toBe(1);
  expect(count(html, /class="dmap-gate"/g)).toBe(1);
});

test("a link away or standing by carries no packet, and its gate takes its tone", () => {
  const html = draw(state("unreachable", false), state("standby", false), false);
  expect(count(html, /<animateMotion/g)).toBe(0);
  expect(html).toContain('class="dmap-gate" data-tone="unreachable"');
});
