type RecordSamples = (on: boolean) => { frames: number[]; longTasks: number[] };

/** Installed before the app loads. Playwright evaluates this and `recording` separately in the page. */
export function installRenderProbe(): void {
  // Each terminal registers its core's screen in __dorifaceTerminalScreens (use-terminal-attach.ts): a build drawing
  // with WebGL keeps no row text in the DOM (#2810). A pane's text is its DOM rows, then that screen where registered.
  const screens: Record<string, () => string> = {};
  const benchPaneText = (address: string): string => {
    const shown = document.querySelector(`[data-terminal="${address}"]`)?.textContent ?? "";
    const screen = screens[address];
    return screen === undefined ? shown : `${shown}\n${screen()}`;
  };

  const frames: number[] = [];
  const longTasks: number[] = [];
  // An unselected app tab is still in a visible document. Cancel the callback itself, not just timestamp collection.
  let frame: number | null = null;
  const tick = (stamp: number): void => {
    frames.push(stamp);
    frame = requestAnimationFrame(tick);
  };
  const benchProbe: RecordSamples = (on) => {
    if (on) {
      frames.length = 0;
      longTasks.length = 0;
      frame ??= requestAnimationFrame(tick);
    } else if (frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
    return { frames: [...frames], longTasks: [...longTasks] };
  };
  Object.assign(window, { benchProbe, benchPaneText, __dorifaceTerminalScreens: screens });
  new PerformanceObserver((list) => {
    if (frame !== null) for (const entry of list.getEntries()) longTasks.push(entry.duration);
  }).observe({ type: "longtask" });
}

export const recording: RecordSamples = (on) => {
  const record: RecordSamples = Reflect.get(window, "benchProbe");
  return record(on);
};
