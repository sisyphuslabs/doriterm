// The scene the child-session-rows specs share: a pinned parent with two sub-agents and a plain session, captured
// per width and theme as QA_PHASE when QA_SHOTS_DIR is set.
import { runAddress } from "./run-address.ts";
import type { Locator, Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { hcOn } from "./machine-switch.ts";

const SHOTS_DIR = process.env["QA_SHOTS_DIR"];
const PHASE = process.env["QA_PHASE"] ?? "after";
const SPACE = "workspace-main";

/** A stand-in agent reporting `state`, optionally under `parent` and pinned, as an hc label pins it. */
function start(name: string, state: string, options: { parent?: string; pinned?: boolean } = {}): string {
  const report = `printf '\\033]7501;state=${state}\\033\\\\'; sleep 600; :`;
  const out = hcOn("host", [
    "run",
    "--bg",
    ...(options.parent === undefined ? [] : ["--parent", options.parent]),
    "--name",
    name,
    "--label",
    `space=${SPACE}`,
    ...(options.pinned === true ? ["--label", "herdr.pinned=1"] : []),
    "--",
    "sh",
    "-c",
    report,
  ]);
  return runAddress(out);
}

const said = (text: string) => btoa(text);

/** The scene: a pinned parent with a working and an idle sub-agent, and a plain pinned session after them. */
export function scene(run: string) {
  const names = {
    parent: `lead-${run}`,
    working: `child-working-${run}`,
    idle: `child-idle-${run}`,
    plain: `plain-${run}`,
  };
  const parent = start(names.parent, `idle:msg=${said("Waiting on two sub-agents")}`, { pinned: true });
  const working = start(names.working, `working:msg=${said("Running the e2e suite")}`, { parent });
  const idle = start(names.idle, "idle", { parent });
  const plain = start(names.plain, `idle:msg=${said("1 monitor live")}`, { pinned: true });
  return { names, addresses: [working, idle, parent, plain] };
}

export async function useTheme(page: Page, theme: "dark" | "light") {
  await page.emulateMedia({ colorScheme: theme });
  await page.addInitScript(
    (chosen) => {
      localStorage.setItem("doriface.appearance", JSON.stringify({ theme: chosen, custom: [] }));
    },
    theme === "dark" ? "night" : "day",
  );
}

export async function shot(page: Page, name: string) {
  if (SHOTS_DIR === undefined) return;
  mkdirSync(SHOTS_DIR, { recursive: true });
  // Two frames after the last layout, so a fold's arrival has finished drawing.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Number.POSITIVE_INFINITY)
        .map((animation) => animation.finished),
    ),
  );
  await page.screenshot({ path: join(SHOTS_DIR, `${PHASE}-${name}.png`) });
}

export const centreX = (box: { x: number; width: number }) => box.x + box.width / 2;

/** The borders a row's own boxes draw (its button, the box around it, a card's body): a row's edges, if any. */
export const borders = (row: Locator) =>
  row.evaluate((el) =>
    [el, el.parentElement, el.querySelector("[data-card-body]")].flatMap((node) => {
      if (node === null) return [];
      const style = getComputedStyle(node);
      return ["Top", "Right", "Bottom", "Left"]
        .map((side) => Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)))
        .filter((width) => width > 0);
    }),
  );

export const THEMES = ["dark", "light"] as const;
