/**
 * What an agent may send to a browser pane (#3207). `Target.*` and `Browser.getVersion` are answered by the session
 * itself, never forwarded, because Electron's debugger can list and attach the app's own window and every other view.
 * Page commands are only those omowright's page path sends (omowright `OMOWRIGHT_PAGE_CDP_METHODS`), minus cookie
 * reads and file uploads.
 */

/** Commands answered here: the one page is the whole browser the agent sees. */
const EMULATED = new Set([
  "Browser.getVersion",
  "Target.setDiscoverTargets",
  "Target.getTargets",
  "Target.getTargetInfo",
  "Target.attachToTarget",
  "Target.detachFromTarget",
  "Target.activateTarget",
  "Target.setAutoAttach",
  "Target.closeTarget",
  "Target.createTarget",
]);

/** Commands forwarded to the agent's own child session on the page. */
export const PAGE_METHODS: ReadonlySet<string> = new Set([
  "DOM.describeNode",
  "DOM.enable",
  "DOM.getBoxModel",
  "DOM.getContentQuads",
  "DOM.getDocument",
  "DOM.querySelectorAll",
  "DOM.resolveNode",
  "DOM.scrollIntoViewIfNeeded",
  "Emulation.setDeviceMetricsOverride",
  "Emulation.setEmulatedMedia",
  "Emulation.setFocusEmulationEnabled",
  "Input.dispatchKeyEvent",
  "Input.dispatchMouseEvent",
  "Input.insertText",
  "Inspector.enable",
  "Network.disable",
  "Network.enable",
  "Network.getResponseBody",
  "Page.addScriptToEvaluateOnNewDocument",
  "Page.captureScreenshot",
  "Page.createIsolatedWorld",
  "Page.enable",
  "Page.getFrameTree",
  "Page.getLayoutMetrics",
  "Page.getNavigationHistory",
  "Page.handleJavaScriptDialog",
  "Page.navigate",
  "Page.navigateToHistoryEntry",
  "Page.reload",
  "Page.removeScriptToEvaluateOnNewDocument",
  "Page.screencastFrameAck",
  "Page.setWebLifecycleState",
  "Page.startScreencast",
  "Page.stopScreencast",
  "Runtime.addBinding",
  "Runtime.callFunctionOn",
  "Runtime.disable",
  "Runtime.discardConsoleEntries",
  "Runtime.enable",
  "Runtime.evaluate",
  "Runtime.releaseObject",
  "Runtime.removeBinding",
  "Runtime.runIfWaitingForDebugger",
  "Target.setAutoAttach",
]);

export class CdpError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export const notFound = (method: string): CdpError => new CdpError(-32601, `'${method}' wasn't found`);

const webPage = (url: unknown): boolean => {
  const parsed = typeof url === "string" ? URL.parse(url) : null;
  return parsed !== null && (parsed.protocol === "http:" || parsed.protocol === "https:");
};

/** How a command is handled; `onPage` is true when it names the agent's page session or one nested under it. */
export function routeOf(
  method: string,
  params: Record<string, unknown>,
  onPage: boolean,
): "emulate" | "forward" | CdpError {
  if (!onPage) return EMULATED.has(method) ? "emulate" : notFound(method);
  if (method === "Page.close" || method === "Target.detachFromTarget") return "emulate";
  if (!PAGE_METHODS.has(method)) return notFound(method);
  if (method === "Page.navigate" && !webPage(params["url"])) {
    return new CdpError(-32000, "A browser pane opens only http and https pages");
  }
  return "forward";
}
