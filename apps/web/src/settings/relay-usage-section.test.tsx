import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RelayUsageRows } from "./relay-usage-section.tsx";

test("the relay usage rows show the last 24 hours, each peer and purpose by name, and the days' total", () => {
  const html = renderToStaticMarkup(
    <RelayUsageRows
      usage={{
        since: "2026-12-01T00:00:00.000Z",
        recent: [
          {
            peer: "cGhvbmU",
            name: "my phone",
            kind: "hc",
            relay: "wss://relay.example",
            received: 1_200_000,
            sent: 3400,
          },
          { peer: "c3R1ZGlv", name: null, kind: "mesh", relay: "wss://relay.example", received: 10, sent: 20 },
        ],
        quarters: [{ at: "2026-12-01T09:00:00.000Z", received: 1_200_010, sent: 3420 }],
        days: [
          { day: "2026-11-30", received: 1000, sent: 0 },
          { day: "2026-12-01", received: 1_200_010, sent: 3420 },
        ],
      }}
    />,
  );
  expect(html).toContain("1.2 MB received · 3.4 kB sent");
  expect(html).toContain("my phone · Terminal");
  expect(html).toContain("Unknown device · Mesh sync");
  expect(html).toContain("relay.example");
  expect(html).toContain("Last 2 days");
});
