import type { Page } from "@playwright/test";

// A one-frame flash (#3332): a screen drawn over the one in view for a single state and gone again, as the workspace
// under the phone's Settings sheet was for the frame between the push's end raising it and React hiding it. Any state
// the page holds at the end of a task may be painted, so the watch samples the page at every animation frame and after
// every task that changed the DOM (a MutationObserver's callback runs at the end of that task), and asks, at a grid of
// points, which screen is on top. A slide moves the edge between two screens across a point once; a flash shows the
// point a screen and then the one before it again. Hit testing passes over what is inert or takes no pointer (the
// workspace under Settings, a leaving screen's picture), which is drawn all the same, so each sample lifts both for the
// length of its hit tests, in the same task: nothing is painted in between.

/** A point that showed `flashed` for one state between two states that showed `around`. */
export interface Flash {
  readonly point: readonly [x: number, y: number];
  readonly around: string;
  readonly flashed: string;
  readonly at: number;
}

/** What names the screen a hit belongs to: the nearest of these around it, else the body's child it is in. */
const SCREENS =
  "[data-push-layer], [data-settings-sheet], [data-settings-dialog], [data-workspace] > *, [role='dialog']";

/** Starts watching the page; the call it returns ends the watch and gives the flashes seen. */
export async function watchFlashes(page: Page): Promise<() => Promise<readonly Flash[]>> {
  await page.evaluate((screens) => {
    const ids = new WeakMap<Element, string>();
    let next = 0;
    const nameOf = (element: Element | null): string => {
      if (element === null) return "-";
      const screen = element.closest(screens) ?? element.closest("body > *") ?? element;
      let id = ids.get(screen);
      if (id === undefined) {
        const named = [...screen.attributes].find((attribute) => attribute.name.startsWith("data-"));
        const kind = named === undefined ? "" : `[${named.name}=${named.value}]`;
        id = `${screen.tagName.toLowerCase()}${kind}.${String(screen.getAttribute("class")).slice(0, 24)}#${++next}`;
        ids.set(screen, id);
      }
      return id;
    };
    const { innerWidth: width, innerHeight: height } = window;
    const points = [0.1, 0.5, 0.9].flatMap((x) =>
      [0.15, 0.5, 0.85].map((y) => [Math.round(width * x), Math.round(height * y)] as const),
    );
    const states: { readonly at: number; readonly tops: readonly string[] }[] = [];
    const t0 = performance.now();
    const everyPointer = Object.assign(document.createElement("style"), {
      textContent: "* { pointer-events: auto !important; }",
    });
    const hitsAsDrawn = (): string[] => {
      const inert = [...document.querySelectorAll("[inert]")];
      for (const element of inert) element.removeAttribute("inert");
      document.head.append(everyPointer);
      const tops = points.map(([x, y]) => nameOf(document.elementFromPoint(x, y)));
      everyPointer.remove();
      for (const element of inert) element.setAttribute("inert", "");
      return tops;
    };
    let observer: MutationObserver | undefined;
    const sample = (): void => {
      const tops = hitsAsDrawn();
      // The sample's own changes are no change of the page's.
      observer?.takeRecords();
      const last = states.at(-1);
      if (last === undefined || last.tops.some((top, i) => top !== tops[i]))
        states.push({ at: performance.now() - t0, tops });
    };
    observer = new MutationObserver(sample);
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
    let watching = true;
    const frame = (): void => {
      if (!watching) return;
      sample();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    Reflect.set(window, "__flashWatch", {
      points,
      states,
      stop: () => {
        watching = false;
        observer?.disconnect();
      },
    });
  }, SCREENS);
  return () =>
    page.evaluate(() => {
      const watch = Reflect.get(window, "__flashWatch") as {
        readonly points: readonly (readonly [number, number])[];
        readonly states: readonly { readonly at: number; readonly tops: readonly string[] }[];
        readonly stop: () => void;
      };
      watch.stop();
      return watch.points.flatMap((point, p) =>
        watch.states.slice(1, -1).flatMap((state, i) => {
          const before = watch.states[i]?.tops[p];
          const after = watch.states[i + 2]?.tops[p];
          const top = state.tops[p];
          return before !== undefined && before === after && top !== before
            ? [{ point, around: before, flashed: top ?? "-", at: Math.round(state.at) }]
            : [];
        }),
      );
    });
}
