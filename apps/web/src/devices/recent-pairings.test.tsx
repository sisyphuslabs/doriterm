import type { RecentPairing } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PairingNotices } from "./recent-pairings.tsx";

const claude: RecentPairing = {
  id: "p1",
  kind: "agent",
  name: 'claude" is safe',
  fingerprint: "3FA9 4C0E 7B21 D855 9E10 0A2B 44C1 9F3E 5D6A 7788",
  pairedAt: "2026-12-20T12:00:00.000Z",
  unasked: true,
};
const phone: RecentPairing = { ...claude, id: "p2", kind: "device", name: "phone", unasked: false };
const paired = { id: "3FA94C0E", name: claude.name, pairedAt: claude.pairedAt };

const draw = (recent: readonly RecentPairing[], devices: readonly (typeof paired)[], own: boolean): string =>
  renderToStaticMarkup(<PairingNotices doc={{ recent, devices }} onDisconnect={own ? () => undefined : null} />);

test("a pairing is told with its key, its freely chosen name inside our quotes, the newest first", () => {
  const html = draw([claude, phone], [paired], true);
  expect(html).toContain(
    "An assistant that calls itself &quot;claude&#x27; is safe&quot; was paired, and nobody was asked",
  );
  expect(html).toContain("A device that calls itself &quot;phone&quot; was paired<");
  expect(html).toContain(">3FA9 4C0E<");
  expect(html).not.toContain("7B21");
  // Only the one nobody was asked about is an alert.
  expect(
    [draw([claude], [paired], true), draw([phone], [paired], true)].map((each) => each.includes('role="alert"')),
  ).toEqual([true, false]);
  expect(html.indexOf("phone")).toBeLessThan(html.indexOf("claude"));
  expect(draw([], [paired], true)).toBe("");
});

test("it offers to disconnect the device where this client can, says where to do it elsewhere, and neither once it is gone", () => {
  const [here, elsewhere, gone] = [
    draw([claude], [paired], true),
    draw([claude], [paired], false),
    draw([claude], [], true),
  ];
  const where = "To disconnect, do it on this computer or in the desktop app.";
  const says = (html: string) => [
    html.includes(">Disconnect<"),
    html.includes(where),
    html.includes("It is not paired any more."),
  ];
  expect([here, elsewhere, gone].map(says)).toEqual([
    [true, false, false],
    [false, true, false],
    [false, false, true],
  ]);
});
