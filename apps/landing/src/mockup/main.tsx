import { TooltipProvider } from "@doriface/ui";
import { lazy, StrictMode, Suspense, useEffect, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { applyFrameMessage, applyTheme, holdMotion } from "./frame-message.ts";

type Scene = () => Promise<{ readonly default: ComponentType }>;

const heroDesktop: Scene = () => import("./scenes/hero-desktop.tsx").then((m) => ({ default: m.HeroDesktop }));

/** Each frame loads only its own scene, so a phone that shows the hero's phone parses that scene alone. */
const SCENES: Readonly<Record<string, Scene>> = {
  desktop: heroDesktop,
  phone: () => import("./scenes/hero-phone.tsx").then((m) => ({ default: m.HeroPhone })),
  workspace: () => import("./scenes/workspace.tsx").then((m) => ({ default: m.Workspace })),
  browser: () => import("./scenes/browser.tsx").then((m) => ({ default: m.BrowserScene })),
  files: () => import("./scenes/files.tsx").then((m) => ({ default: m.FilesScene })),
  "phone-agents": () => import("./scenes/phone-agents.tsx").then((m) => ({ default: m.PhoneAgents })),
  agents: () => import("./scenes/agents.tsx").then((m) => ({ default: m.AgentsScene })),
  devices: () => import("./scenes/devices.tsx").then((m) => ({ default: m.DevicesScene })),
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

const Scene = lazy(SCENES[params.get("view") ?? ""] ?? heroDesktop);

/** As in the app, regions that arrive after the scene's first paint ease in (base.css .motion-arrive); that paint does not. */
function Ready() {
  useEffect(() => {
    requestAnimationFrame(() => requestAnimationFrame(() => (document.documentElement.dataset["ready"] = "")));
  }, []);
  return null;
}
const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <TooltipProvider delay={400}>
        <Suspense fallback={null}>
          <Scene />
          <Ready />
        </Suspense>
      </TooltipProvider>
    </StrictMode>,
  );
}
