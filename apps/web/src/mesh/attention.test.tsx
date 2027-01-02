import { meshStatus } from "@doriface/host";
import { meshFixture } from "@doriface/host/testing";
import { MAX_MESH_NOTICES, type MeshNotice, type MeshStatus } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MeshBanners } from "./mesh-banners.tsx";

const NOW = new Date("2026-11-03T12:00:00.000Z");
const fixture = meshFixture(NOW);
const status = meshStatus(fixture.sources, NOW);
const notice = status.notices[0];
if (notice === undefined) throw new Error("the fixture has a standing notice");

const names = new Map<string, string>();
for (const entry of [...status.members, ...status.revoked])
  if (entry.name !== null) names.set(entry.hostId, entry.name);
const nameOf = (hostId: string): string => names.get(hostId) ?? hostId;

const plain = (html: string): string => html.replaceAll(/<[^>]*>/g, "");
const draw = (value: MeshStatus, now: number): string =>
  renderToStaticMarkup(
    <MeshBanners
      status={value}
      disagreement={undefined}
      nameOf={nameOf}
      now={now}
      onRemoved={() => undefined}
      devicesLink="Check your devices"
    />,
  );

describe("the web app's new-member notice", () => {
  test("draws the notice with the name, admitter and fingerprint it had at the join", () => {
    const html = draw(status, NOW.getTime());
    expect(html).toContain(`data-mesh-notice-id="${notice.id}"`);
    expect(html).toContain(`&quot;${notice.name}&quot; joined the mesh`);
    expect(html).toContain(`Admitted by ${nameOf(notice.admittedBy)} on`);
    expect(html).toContain(notice.fingerprint);
  });

  test("every notice of a member offers to disconnect it, by the name it has now, where this app can", () => {
    const joined = { ...notice, hostId: status.members[1]?.hostId ?? "" };
    const at = (hostId: string) => draw({ ...status, notices: [{ ...joined, hostId }] }, NOW.getTime());
    expect(at(joined.hostId)).not.toContain("Disconnect this machine");
    Reflect.set(globalThis, "doriface", { meshRevoke: () => Promise.resolve(null) });
    try {
      expect(at(joined.hostId)).toContain("Disconnect this machine");
      // One that left can be disconnected by nobody.
      expect(at("a".repeat(26))).not.toContain("Disconnect this machine");
    } finally {
      Reflect.deleteProperty(globalThis, "doriface");
    }
    const unasked = { ...joined, name: "old-name", unasked: true } as const;
    expect(plain(draw({ ...status, notices: [unasked] }, NOW.getTime()))).toContain(
      `doriface-host mesh revoke ${status.members[1]?.name}`,
    );
  });

  test("quotes a freely chosen name through shownName so it cannot end its quotation", () => {
    const chosen = 'x" may only read';
    const html = draw({ ...status, notices: [{ ...notice, name: chosen }] }, NOW.getTime());
    expect(html).toContain(`&quot;x&#x27; may only read&quot; joined the mesh`);
  });

  test("a notice stays drawn within its days and disappears at its end", () => {
    const end = Date.parse(notice.until);
    expect(draw(status, end - 1)).toContain('data-mesh-banner="notice"');
    expect(draw(status, end)).not.toContain('data-mesh-banner="notice"');
    expect(draw({ ...status, notices: [] }, NOW.getTime())).not.toContain('data-mesh-banner="notice"');
  });

  test("draws at most the bounded number of standing notices, the newest first", () => {
    const many: MeshNotice[] = Array.from({ length: MAX_MESH_NOTICES + 4 }, (_, index) => ({
      ...notice,
      id: `notice-${index}`,
      name: `box-${index}`,
    }));
    const html = draw({ ...status, notices: many }, NOW.getTime());
    expect(html.match(/data-mesh-banner="notice"/g)).toHaveLength(MAX_MESH_NOTICES);
    expect(html).toContain(`&quot;box-${MAX_MESH_NOTICES + 3}&quot; joined the mesh`);
    expect(html).not.toContain(`&quot;box-0&quot; joined the mesh`);
    expect(html).toContain("+4 more joined the mesh in the last 7 days");
    expect(draw({ ...status, noticesMore: 3 }, NOW.getTime())).toContain("+3 more joined");
    expect(draw(status, NOW.getTime())).not.toContain("more joined");
  });

  test("draws a warning while the host cannot read its record of new members, and removes it when it reads", () => {
    for (const [problem, title, text] of [
      [
        "damaged",
        "New-member notices may be missing",
        "The record of new members on this host was damaged, so earlier joins may be missing.",
      ],
      [
        "unreadable",
        "New-member notices are unavailable",
        "This host cannot read its record of new members, so recent joins are not shown here.",
      ],
    ] as const) {
      const html = draw({ ...status, noticesProblem: problem }, NOW.getTime());
      expect(html).toContain('data-mesh-banner="notices-problem"');
      expect(html).toContain(title);
      expect(html).toContain(text);
      expect(html).not.toContain("mesh-joins");
    }
    expect(draw(status, NOW.getTime())).not.toContain('data-mesh-banner="notices-problem"');
    // Missing joins can be put away on this device; a record that cannot be read now cannot.
    const damaged = { ...status, noticesProblem: "damaged" as const, noticesLost: "loss-1" };
    expect(draw(damaged, NOW.getTime())).toContain("I have seen this");
    expect(draw(damaged, NOW.getTime())).toContain("Check your devices");
    expect(draw({ ...status, noticesProblem: "unreadable" }, NOW.getTime())).not.toContain("I have seen this");
  });
});
