import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { ToastProvider, useToastManager } from "@doriface/ui";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CopyPathButton } from "./copy-path.tsx";

const PATHS = ["/Users/영제/My Project/notes v2.md", "C:\\Users\\me\\프로젝트\\notes.md", "/tmp/a  b/c'd\"e.txt"];

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

let root: Root | null = null;
let container: HTMLElement | null = null;
let notices: ReturnType<typeof useToastManager>["toasts"] = [];

function Notices() {
  notices = useToastManager().toasts;
  return null;
}

afterEach(async () => {
  if (root !== null) await act(async () => root?.unmount());
  container?.remove();
  Reflect.deleteProperty(navigator, "clipboard");
  root = null;
  container = null;
  notices = [];
});

const withClipboard = (clipboard: Pick<Clipboard, "writeText"> | undefined): void => {
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
};

async function mount(path: string): Promise<HTMLButtonElement> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      <ToastProvider>
        <CopyPathButton path={path} />
        <Notices />
      </ToastProvider>,
    ),
  );
  const button = container.querySelector("button");
  if (button === null) throw new Error("the button was not mounted");
  return button;
}

const press = (button: HTMLElement): Promise<void> => act(async () => button.click());

async function drawn(description: ReactNode): Promise<HTMLElement> {
  const shown = document.createElement("div");
  container?.append(shown);
  const body = createRoot(shown);
  await act(async () => body.render(description));
  return shown;
}

test.each(PATHS)("copies %s exactly as the pane holds it and says Copied for a moment", async (path) => {
  const written: string[] = [];
  withClipboard({ writeText: async (text) => void written.push(text) });
  const button = await mount(path);
  expect(button.getAttribute("aria-label")).toBe("Copy path");
  await press(button);
  expect(written).toEqual([path]);
  expect(button.getAttribute("aria-label")).toBe("Copied");
  expect(notices).toHaveLength(0);
});

test("a refused clipboard is reported: the notice carries the path, selected, and the button does not say Copied", async () => {
  const path = PATHS[0] ?? "";
  withClipboard({ writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) });
  const button = await mount(path);
  await press(button);
  expect(button.getAttribute("aria-label")).toBe("Copy path");
  const [notice] = notices;
  expect(notice?.type).toBe("warning");
  expect(notice?.title).toBe("Clipboard access denied");
  expect(notice?.timeout).toBe(0);
  const shown = await drawn(notice?.description);
  expect(shown.querySelector('[data-selectable="all"]')?.textContent).toBe(path);
  expect(getSelection()?.toString()).toBe(path);
});

test("a browser without a clipboard (an insecure origin) gets the same notice", async () => {
  const path = PATHS[1] ?? "";
  withClipboard(undefined);
  const button = await mount(path);
  await press(button);
  expect(notices[0]?.title).toBe("Clipboard access denied");
  const shown = await drawn(notices[0]?.description);
  expect(shown.querySelector('[data-selectable="all"]')?.textContent).toBe(path);
  expect(getSelection()?.toString()).toBe(path);
});
