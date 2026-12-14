// The phone redesign's three screens (P1 Agents, P2 a space's tab map, P3 split focus) against data shaped like the
// mockup's, so each capture can be laid beside its mockup crop (docs/design/app/phone-mockup-*).
import type { Page } from "@playwright/test";
import { agentRow, endAgent } from "./agents.ts";
import type { Shot } from "./capture-shots.ts";
import { expect } from "./fixtures.ts";
import { seedSpaces } from "./layout-doc.ts";
import { hcOn } from "./machine-switch.ts";

type Core = "host" | "machine";

/** Started by a shot, ended once it is taken. */
let started: { core: Core; address: string }[] = [];

/** A terminal reporting an agent's state, app and last message (OSC 7501), with a few lines of output. */
function startReporting(
  core: Core,
  name: string,
  space: string,
  lines: readonly string[],
  report?: { readonly state: string; readonly app?: string; readonly msg?: string },
): string {
  const fields =
    report === undefined
      ? ""
      : [
          `state=${report.state}`,
          ...(report.app === undefined ? [] : [`app=${report.app}`]),
          ...(report.msg === undefined ? [] : [`msg=${btoa(report.msg)}`]),
        ].join(":");
  const osc = report === undefined ? "" : `printf '\\033]7501;${fields}\\033\\\\'; `;
  const script = `${osc}printf '%s\\n' ${lines.map((line) => `'${line}'`).join(" ")}; sleep 600; :`;
  const out = hcOn(core, ["run", "--bg", "--name", name, "--label", `space=${space}`, "--", "sh", "-c", script]);
  const parsed: unknown = JSON.parse(out);
  if (typeof parsed !== "object" || parsed === null || !("address" in parsed)) throw new Error(out);
  const address = String(parsed.address);
  started.push({ core, address });
  return address;
}

export const endStarted = (): void => {
  for (const { core, address } of started.toReversed()) endAgent(core, address);
  started = [];
};

/** The agents of the mockup's P1, on this machine and on build-box. */
export function startMockupAgents(): Record<string, string> {
  return {
    migrate: startReporting("machine", "migrate-db", "api", ["Comparing the two indexes"], {
      state: "blocked",
      app: "claude",
      msg: "Which index should I keep: (1) user_id, created_at or (2) user_id only?",
    }),
    flaky: startReporting("machine", "flaky-test", "api", ["50 of 50 runs pass"], {
      state: "done",
      app: "codex",
      msg: "Fixed: the retry test waited on the real clock. 50 of 50 runs pass.",
    }),
    lead: startReporting("host", "lead", "infra", ["tail -f relay.log"], {
      state: "working",
      app: "omo",
      msg: "Reading the relay logs for the 14:02 reconnect",
    }),
    docs: startReporting(
      "host",
      "docs",
      "website",
      ["Editing guide/install.md", "+ ## Install on a phone", "+ Open the app, scan the", "+ code on your computer."],
      { state: "working", app: "claude", msg: "Editing guide/install.md" },
    ),
    zsh: startReporting("host", "zsh", "website", [
      "~/website $ git log -3 --oneline",
      "a41c2e1 release: 2.4.0",
      "7f0b9d2 docs: install on a phone",
      "19ce0aa fix: retry header",
    ]),
    vite: startReporting("host", "vite", "website", ["VITE v7.1.2", "ready in 412 ms"]),
    logs: startReporting("host", "logs", "website", ["GET / 200 4ms", "GET /docs 200 6ms"]),
    sh: startReporting("host", "sh", "website", ["~/website $"]),
  };
}

const deployAddress = (): string => {
  const listed: unknown = JSON.parse(hcOn("host", ["ls", "--json"]));
  const terminals = typeof listed === "object" && listed !== null ? Reflect.get(listed, "terminals") : undefined;
  const found = Array.isArray(terminals)
    ? terminals.find(
        (entry: unknown) => typeof entry === "object" && entry !== null && Reflect.get(entry, "name") === "deploy",
      )
    : undefined;
  const address = typeof found === "object" && found !== null ? Reflect.get(found, "address") : undefined;
  if (typeof address !== "string") throw new Error("no deploy terminal");
  return address;
};

/** The mockup's website space: release split in two, docs alone, preview in three. */
export function seedWebsite(agents: Record<string, string>): void {
  const at = (key: string): string => agents[key] ?? "";
  // Outside CAPTURE's demo there is no "deploy" terminal: start one, ended with the rest.
  if (!hcOn("host", ["ls", "--json"]).includes('"name":"deploy"'))
    startReporting("host", "deploy", "website", ["$ ./deploy.sh"]);
  seedSpaces([
    {
      folder: "",
      id: "spc-mock-website",
      name: "website",
      tabs: [
        { id: "tb-mock-release", name: "release", terminal: deployAddress(), beside: [at("zsh")] },
        { id: "tb-mock-docs", name: "docs", terminal: at("docs") },
        { id: "tb-mock-preview", name: "preview", terminal: at("vite"), beside: [at("logs"), at("sh")] },
      ],
    },
  ]);
}

export const openWebsite = async (page: Page): Promise<void> => {
  await page.goto("/");
  await page.getByRole("button", { name: "Spaces", exact: true }).click();
  await page
    .getByRole("button", { name: /^website\b/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "website", exact: true })).toBeVisible({ timeout: 20_000 });
};

export const PHONE_MOCKUP_SHOTS: readonly Shot[] = [
  {
    name: "phone-mockup-agents",
    start: "connected",
    only: "390",
    run: async (page) => {
      startMockupAgents();
      await page.goto("/");
      await expect(agentRow(page, "migrate-db", true)).toBeVisible({ timeout: 20_000 });
      await expect(agentRow(page, "lead", false)).toBeVisible({ timeout: 20_000 });
    },
    cleanup: endStarted,
  },
  {
    name: "phone-mockup-space",
    start: "connected",
    only: "390",
    run: async (page) => {
      seedWebsite(startMockupAgents());
      await openWebsite(page);
      await expect(page.getByRole("button", { name: /\bpreview\b/ }).first()).toBeVisible({ timeout: 20_000 });
    },
    cleanup: endStarted,
  },
  {
    name: "phone-mockup-split",
    start: "connected",
    only: "390",
    run: async (page) => {
      seedWebsite(startMockupAgents());
      await openWebsite(page);
      await page
        .getByRole("button", { name: /\brelease\b/ })
        .first()
        .click();
      await expect(page.locator("[data-split-focus]")).toBeVisible({ timeout: 20_000 });
      await expect(page.locator("[data-split-half]").nth(1)).toContainText("a41c2e1", { timeout: 20_000 });
    },
    cleanup: endStarted,
  },
];
