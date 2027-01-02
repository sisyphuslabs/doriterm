import { GIT_FACTS_DOC } from "@doriface/protocol";
import { expect, openNewTerminal, test } from "./fixtures.ts";
import { routeHcSocket } from "./hc-socket.ts";
import { setCoreDoc } from "./core-doc.ts";

test.use({ serviceWorkers: "block" });

/** The mesh reader's document reads: the mesh status, its approval and the joins. */
const MESH_READ = /"method":"doc\.get","params":\{"name":"doriface-(mesh|mesh-approve|joins)"/;
const JOINS_READ = /"method":"doc\.get","params":\{"name":"doriface-joins"\}/;
const FACTS_READ = new RegExp(`"method":"doc\\.get","params":\\{"name":"${GIT_FACTS_DOC}"`);
const idOf = (frame: string): string | undefined => /"id":(\d+)/.exec(frame)?.[1];

test("opening the command palette draws nothing of the workspace again", async ({ page }) => {
  const socket = await routeHcSocket(page);
  await page.goto("/");
  await openNewTerminal(page);
  const address = await (await openNewTerminal(page)).getAttribute("data-terminal");
  // Loaded again, so that nothing the New tab menu left behind is still settling. The host's mesh answers are held so
  // that they arrive after the first look, as they did when this failed once on dev.
  const sent = socket.sent().length;
  const releaseMeshReads = socket.holdFromHost((frame) => {
    if (!frame.includes('"result"') && !frame.includes('"error"')) return false;
    const id = idOf(frame);
    if (id === undefined) return false;
    return socket
      .sent()
      .slice(sent)
      .some((each) => idOf(each) === id && MESH_READ.test(each));
  });
  setCoreDoc(GIT_FACTS_DOC, null);
  await page.reload();
  const terminal = page.locator(`[data-terminal="${address}"]`);
  await expect(terminal).toContainText("$", { timeout: 15_000 });
  await expect(terminal.getByRole("textbox")).toBeFocused();
  await expect
    .poll(() =>
      socket
        .sent()
        .slice(sent)
        .some((frame) => JOINS_READ.test(frame)),
    )
    .toBe(true);

  // React gives an element a new props object whenever its component draws again.
  const drawn = await page.evaluateHandle(() => {
    const elements = [...document.querySelectorAll("#root *")];
    // The same key on every element of the page.
    const key = elements.flatMap(Object.keys).find((name) => name.startsWith("__reactProps$")) ?? "";
    const before = elements.map((element) => ({ element, props: Reflect.get(element, key) as unknown }));
    return {
      known: before.filter((each) => each.props !== undefined).length,
      again: () =>
        before
          .filter((each) => Reflect.get(each.element, key) !== each.props)
          .map(({ element }) => element.outerHTML.slice(0, 80)),
    };
  });
  // Without React's props on the elements the check below would say nothing.
  expect(await drawn.evaluate(({ known }) => known)).toBeGreaterThan(100);
  await page.keyboard.press("Control+Shift+P");
  await expect(page.getByRole("combobox", { name: "Command" })).toBeFocused();
  releaseMeshReads();
  // A computer writes its git facts, and no row shows anything else for it (#5332).
  const asked = socket.sent().length;
  setCoreDoc(GIT_FACTS_DOC, { v: 1, dirs: {} });
  const factsRead = (): string | undefined =>
    socket
      .sent()
      .slice(asked)
      .find((frame) => FACTS_READ.test(frame));
  await expect
    .poll(() => {
      const id = idOf(factsRead() ?? "");
      return id !== undefined && socket.received().some((frame) => idOf(frame) === id && frame.includes('"dirs"'));
    })
    .toBe(true);
  // Two frames: the page has taken the answers and drawn what they change.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await drawn.evaluate(({ again }) => again())).toEqual([]);
});
