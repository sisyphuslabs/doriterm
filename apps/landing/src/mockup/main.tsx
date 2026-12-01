import { TooltipProvider } from "@doriface/ui";
import { StrictMode, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { applyFrameMessage, applyTheme, holdMotion } from "./frame-message.ts";
import { AgentsScene } from "./scenes/agents.tsx";
import { BrowserScene } from "./scenes/browser.tsx";
import { DevicesScene } from "./scenes/devices.tsx";
import { FilesScene } from "./scenes/files.tsx";
import { HeroDesktop } from "./scenes/hero-desktop.tsx";
import { HeroPhone } from "./scenes/hero-phone.tsx";
import { PhoneAgents } from "./scenes/phone-agents.tsx";
import { Workspace } from "./scenes/workspace.tsx";

const SCENES: Readonly<Record<string, ComponentType>> = {
  desktop: HeroDesktop,
  phone: HeroPhone,
  workspace: Workspace,
  browser: BrowserScene,
  files: FilesScene,
  "phone-agents": PhoneAgents,
  agents: AgentsScene,
  devices: DevicesScene,
};

const params = new URLSearchParams(location.search);
applyTheme(document.documentElement, params.get("theme"));
// Only the landing page on this same origin may re-theme the mockup or pause its motion.
addEventListener("message", (event: MessageEvent<unknown>) => {
  if (event.origin !== location.origin) return;
  applyFrameMessage(document.documentElement, event.data);
  if (typeof event.data === "object" && event.data !== null && "motionPaused" in event.data) {
    holdMotion(document, document.documentElement.dataset["motion"] === "paused");
  }
});
// A picture of the app, not the app: nothing in it takes focus or input.
document.body.inert = true;

const Scene = SCENES[params.get("view") ?? ""] ?? HeroDesktop;
const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <TooltipProvider delay={400}>
        <Scene />
      </TooltipProvider>
    </StrictMode>,
  );
  // As in the app, regions that arrive after the first paint ease in (base.css .motion-arrive); the first frame does not.
  requestAnimationFrame(() => requestAnimationFrame(() => (document.documentElement.dataset["ready"] = "")));
}
