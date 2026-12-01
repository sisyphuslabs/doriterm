import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ExtraKeysBar, KeyboardButton } from "./extra-keys-bar.tsx";
import { DEFAULT_EXTRA_KEYS } from "./extra-keys-defaults.tsx";

/** The bar's own chrome, which is not a key of the person's row. */
const CHROME = new Set([
  "Terminal keys",
  "Keys",
  "Actions",
  "Arrow keys",
  "Switch session",
  "Paste",
  "Return",
  "Type in a field",
  "Hide keyboard",
]);

/** The names of the bar's keys, in the order they are drawn. */
const drawnKeys = (markup: string): readonly string[] =>
  [...markup.matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1] ?? "").filter((name) => !CHROME.has(name));

describe("the keys bar without a keys prop", () => {
  // The landing page's mockup draws the bar with latched keys and nothing else; when the person's keys became a prop,
  // that call rendered an empty bar (#770). A caller with no keys of its own keeps the built-in row.
  test("still draws the built-in row rather than an empty one", () => {
    const markup = renderToStaticMarkup(<ExtraKeysBar latched={["ctrl"]} />);
    // The pad's key is one of the row's entries, drawn once, where the row puts it (chrome's name, so filtered here).
    expect(drawnKeys(markup)).toEqual(
      DEFAULT_EXTRA_KEYS.map((entry) => entry.name).filter((name) => !CHROME.has(name)),
    );
    expect(markup).toContain('aria-label="Control Z"');
    expect(markup.match(/aria-label="Arrow keys"/g)).toHaveLength(1);
  });

  test("draws the keys it is given instead, in that order", () => {
    const keys = [
      { id: "ctrl", label: "ctrl", name: "Control", modifier: true },
      { id: "esc", label: "esc", name: "Escape" },
    ];
    const markup = renderToStaticMarkup(<ExtraKeysBar keys={keys} />);
    expect(drawnKeys(markup)).toEqual(["Control", "Escape"]);
    expect(markup).not.toContain('aria-label="Arrow left"');
    // A row without the pad's key still gets one, at the strip's end, so the arrows are never out of reach.
    expect(markup.match(/aria-label="Arrow keys"/g)).toHaveLength(1);
  });
});

/** The bar's markup from its pinned group on. */
const pinned = (markup: string): string => markup.slice(markup.indexOf('aria-label="Actions"'));

describe("the input card's toggle (#3292)", () => {
  const esc = { id: "esc", label: "esc", name: "Escape" };
  const compose = { id: "compose", label: "Type", name: "Type in a field" };

  test("a row without it draws none, and the pinned end is the mic and the keyboard's button", () => {
    const markup = renderToStaticMarkup(
      <ExtraKeysBar keys={[esc]} onInputBox={() => undefined} mic={<button type="button" aria-label="Dictate" />} />,
    );
    expect(markup).not.toContain('aria-label="Type in a field"');
    expect([...pinned(markup).matchAll(/aria-label="([^"]+)"/g)].map((match) => match[1])).toEqual([
      "Actions",
      "Dictate",
      "Hide keyboard",
    ]);
  });

  test("a row with it draws it once, where the row puts it, in the strip", () => {
    const markup = renderToStaticMarkup(<ExtraKeysBar keys={[compose, esc]} onInputBox={() => undefined} inputBox />);
    expect(markup.match(/aria-label="Type in a field"/g)).toHaveLength(1);
    expect(markup.indexOf('aria-label="Type in a field"')).toBeLessThan(markup.indexOf('aria-label="Escape"'));
    expect(pinned(markup)).not.toContain('aria-label="Type in a field"');
    expect(markup).toContain('aria-label="Type in a field" aria-pressed="true"');
  });
});

/** The pointers whose pointerdown on the keyboard button start a press, as `onPressStart` hears them. */
function pressStarts(...pointers: readonly { button: number; isPrimary: boolean; pointerId: number }[]) {
  const started: string[] = [];
  const element = KeyboardButton({ onPressStart: (_button, pointerId) => void started.push(`press:${pointerId}`) });
  for (const pointer of pointers) element.props.onPointerDown({ ...pointer, currentTarget: {} });
  return started;
}

describe("the keyboard button's press start (#2048)", () => {
  test("a primary press starts one, with its pointer", () => {
    expect(pressStarts({ button: 0, isPrimary: true, pointerId: 7 })).toEqual(["press:7"]);
  });

  // A secondary press ends in contextmenu or auxclick, never in the click that would end what its start let go.
  test("a secondary press (a trackpad right-click) and a second finger start none", () => {
    expect(
      pressStarts({ button: 2, isPrimary: true, pointerId: 1 }, { button: 0, isPrimary: false, pointerId: 2 }),
    ).toEqual([]);
  });
});
