import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { WTerm } from "@wterm/react";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { usePreedit } from "../terminal/use-preedit.ts";
import { SurfaceProvider } from "./interaction.tsx";
import { SelectSearchLine } from "./controls/option-text.tsx";
import { SUPPORTED_KINDS } from "./kinds.tsx";
import { DspSession } from "./session.ts";
import { DspSurfaceView } from "./surface-view.tsx";

const encoder = new TextEncoder();

interface FakeTerminalHost {
  readonly wt: WTerm;
  readonly textarea: HTMLTextAreaElement;
  readonly emitWebKitPreedit: (text: string) => void;
}

function createFakeTerminalHost(): FakeTerminalHost {
  const host = document.createElement("div");
  host.className = "wterm";
  const textarea = document.createElement("textarea");
  host.appendChild(textarea);
  document.body.appendChild(host);

  let preeditListener: ((text: string) => void) | null = null;
  const wt = {
    element: host,
    bridge: null,
    setPreeditListener(listener: ((text: string) => void) | null) {
      preeditListener = listener;
    },
  } as unknown as WTerm;

  return {
    wt,
    textarea,
    emitWebKitPreedit: (text) => preeditListener?.(text),
  };
}

function sendFrame(session: DspSession, seq: number, ops: unknown[]): void {
  const payload = `\u001b_dsp;f;${JSON.stringify({ sf: "omo", s: seq, ops })}\u001b\\`;
  session.read(encoder.encode(payload));
}

function openComposerSession(initialProps: Record<string, unknown>, extraDockNodes: unknown[] = []): DspSession {
  const session = new DspSession(
    {
      reply: () => undefined,
      size: () => ({ cols: 80, cellWidth: 8, cellHeight: 17 }),
      dark: () => true,
      line: () => 0,
      dropped: () => undefined,
    },
    SUPPORTED_KINDS,
  );
  session.read(encoder.encode('\u001b_dsp;o;{"id":"omo","mode":"inline","title":"omo","role":"omo.session"}\u001b\\'));
  sendFrame(session, 1, [
    ["add", "main", "omo", null, { id: "main", k: "col", p: {}, c: [] }],
    [
      "add",
      "dock",
      "omo",
      null,
      {
        id: "dock",
        k: "col",
        p: {},
        c: [
          {
            id: "dock/editor",
            k: "editor",
            p: { role: "omo.composer", ...initialProps },
            c: [],
          },
          ...extraDockNodes,
        ],
      },
    ],
  ]);
  return session;
}

function ComposerHarness({
  session,
  wt,
  paneFocused,
}: {
  readonly session: DspSession;
  readonly wt: WTerm;
  readonly paneFocused: boolean;
}) {
  const preedit = usePreedit(wt);
  return createElement(DspSurfaceView, {
    session,
    preedit,
    paneFocused,
    onPointerEnd: () => undefined,
  });
}

function SearchAndComposerHarness({ session, wt }: { readonly session: DspSession; readonly wt: WTerm }) {
  const preedit = usePreedit(wt);
  const snapshot = session.getSnapshot();
  const rootNode = snapshot.surface?.root ?? { id: "omo", k: "col", p: {}, c: [] };
  return createElement(
    "div",
    null,
    createElement(DspSurfaceView, { session, preedit, onPointerEnd: () => undefined }),
    createElement(SurfaceProvider, {
      root: rootNode,
      blobs: snapshot.blobs,
      preedit,
      send: () => undefined,
      children: createElement(SelectSearchLine, {
        query: "g",
        cursor: 1,
        count: undefined,
        placeholder: "Search models",
      }),
    }),
  );
}

function fireComposition(
  textarea: HTMLTextAreaElement,
  type: "compositionstart" | "compositionupdate" | "compositionend",
  data: string,
): void {
  const event = new Event(type, { bubbles: true }) as CompositionEvent;
  Object.defineProperty(event, "data", { value: data });
  textarea.dispatchEvent(event);
}

describe("DSP native composer cursor and live IME preedit", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeAll(() => {
    GlobalRegistrator.register();
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterEach(() => {
    if (root !== null) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    document.body.innerHTML = "";
  });

  afterAll(async () => {
    await GlobalRegistrator.unregister();
  });

  function mount(session: DspSession, host: FakeTerminalHost): HTMLElement {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(createElement(ComposerHarness, { session, wt: host.wt, paneFocused: true }));
    });
    const textbox = container.querySelector<HTMLElement>('[role="textbox"]');
    if (textbox === null) throw new Error("expected composer textbox to render");
    return textbox;
  }

  function setPaneFocused(session: DspSession, host: FakeTerminalHost, paneFocused: boolean): void {
    act(() => {
      root?.render(createElement(ComposerHarness, { session, wt: host.wt, paneFocused }));
    });
  }

  test("renders the cursor highlight at the real editor offset including surrogate pairs and newlines", () => {
    const host = createFakeTerminalHost();
    const session = openComposerSession({ text: "hello", cursor: 2 });
    const textbox = mount(session, host);

    const cursorSpan = textbox.querySelector("[data-dsp-cursor]");
    expect(cursorSpan?.textContent).toBe("l");
    expect(textbox.textContent).toBe("hello");
    // A thin caret sits beside the character (styles.css draws it as a ::before on this span); the character itself
    // is not inverse-coloured to look covered the way the real terminal's own block cursor does.
    expect(cursorSpan?.className).not.toContain("bg-term-cursor");
    expect(cursorSpan?.className).not.toContain("text-term-bg");

    act(() => {
      sendFrame(session, 2, [["set", "dock/editor", { text: "heXllo", cursor: 3 }]]);
    });
    expect(textbox.querySelector("[data-dsp-cursor]")?.textContent).toBe("l");
    expect(textbox.textContent).toBe("heXllo");

    act(() => {
      sendFrame(session, 3, [["set", "dock/editor", { text: "a😀b", cursor: 1 }]]);
    });
    expect(textbox.querySelector("[data-dsp-cursor]")?.textContent).toBe("😀");
    expect(textbox.textContent).toBe("a😀b");

    act(() => {
      sendFrame(session, 4, [["set", "dock/editor", { text: "ab\ncd", cursor: 2 }]]);
    });
    expect(textbox.querySelector("[data-dsp-cursor]")?.textContent).toBe(" ");
    expect(textbox.textContent).toBe("ab \ncd");
  });

  test("draws the cursor only while its pane is focused", () => {
    const host = createFakeTerminalHost();
    const session = openComposerSession({ text: "hello", cursor: 2 });
    const textbox = mount(session, host);
    expect(textbox.querySelector("[data-dsp-cursor]")?.textContent).toBe("l");

    setPaneFocused(session, host, false);
    expect(textbox.querySelector("[data-dsp-cursor]")).toBeNull();
    expect(textbox.textContent).toBe("hello");

    setPaneFocused(session, host, true);
    expect(textbox.querySelector("[data-dsp-cursor]")?.textContent).toBe("l");
  });

  test("displays live Hangul composition inline at the cursor and commits cleanly without duplication", () => {
    const host = createFakeTerminalHost();
    const session = openComposerSession({ text: "ab cd", cursor: 2 });
    const textbox = mount(session, host);

    act(() => {
      fireComposition(host.textarea, "compositionstart", "");
      fireComposition(host.textarea, "compositionupdate", "ㅎ");
    });
    expect(textbox.querySelector("[data-dsp-preedit]")?.textContent).toBe("ㅎ");
    expect(textbox.querySelector("[data-dsp-cursor]")).toBeNull();
    expect(textbox.textContent).toBe("abㅎ cd");

    act(() => {
      fireComposition(host.textarea, "compositionupdate", "하");
    });
    expect(textbox.querySelector("[data-dsp-preedit]")?.textContent).toBe("하");
    expect(textbox.textContent).toBe("ab하 cd");

    act(() => {
      fireComposition(host.textarea, "compositionupdate", "한");
    });
    expect(textbox.querySelector("[data-dsp-preedit]")?.textContent).toBe("한");
    expect(textbox.textContent).toBe("ab한 cd");

    act(() => {
      fireComposition(host.textarea, "compositionend", "한");
    });
    expect(textbox.querySelector("[data-dsp-preedit]")).toBeNull();

    act(() => {
      sendFrame(session, 2, [["set", "dock/editor", { text: "ab한 cd", cursor: 3 }]]);
    });
    expect(textbox.querySelector("[data-dsp-preedit]")).toBeNull();
    expect(textbox.textContent).toBe("ab한 cd");
    expect(textbox.querySelector("[data-dsp-cursor]")?.textContent).toBe(" ");
  });

  test("hides placeholder while composing in an empty composer and supports WebKit preedit listener", () => {
    const host = createFakeTerminalHost();
    const session = openComposerSession({ text: "", cursor: 0, placeholder: "Message omo" });
    const textbox = mount(session, host);

    expect(textbox.textContent).toContain("Message omo");

    act(() => {
      host.emitWebKitPreedit("ㅎ");
    });
    expect(textbox.querySelector("[data-dsp-preedit]")?.textContent).toBe("ㅎ");
    expect(textbox.textContent).toBe("ㅎ");

    act(() => {
      host.emitWebKitPreedit("한");
    });
    expect(textbox.querySelector("[data-dsp-preedit]")?.textContent).toBe("한");
    expect(textbox.textContent).toBe("한");

    act(() => {
      host.emitWebKitPreedit("");
    });
    expect(textbox.querySelector("[data-dsp-preedit]")).toBeNull();
    expect(textbox.textContent).toContain("Message omo");
  });

  test("routes preedit to an open model search input instead of an unfocused composer", () => {
    const host = createFakeTerminalHost();
    const session = openComposerSession({ text: "draft", cursor: 5, focused: false });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(createElement(SearchAndComposerHarness, { session, wt: host.wt }));
    });
    const textbox = container.querySelector<HTMLElement>('[role="textbox"]');
    if (textbox === null) throw new Error("expected composer textbox to render");

    act(() => {
      fireComposition(host.textarea, "compositionupdate", "한");
    });
    expect(textbox.querySelector("[data-dsp-preedit]")).toBeNull();
    expect(container.querySelector(".sf-select-field [data-dsp-preedit]")?.textContent).toBe("한");

    act(() => {
      fireComposition(host.textarea, "compositionend", "한");
    });
    expect(container.querySelector("[data-dsp-preedit]")).toBeNull();
  });
});
