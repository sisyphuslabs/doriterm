import { expect, test } from "bun:test";
import { resolve } from "node:path";

// Follow local imports through any re-exports, without depending on a bundler's chunk names or minified sizes.
async function includesLayout(entry: string) {
  const layout = resolve(import.meta.dir, "settings-layout.tsx");
  const { metafile } = await Bun.build({
    entrypoints: [resolve(import.meta.dir, entry)],
    target: "browser",
    packages: "external",
    // Vite resolves the audio worklet as a URL, not a module in the page.
    external: ["*?worker&url"],
    metafile: true,
  });
  if (metafile === undefined) throw new Error("Missing bundle inputs");
  return Object.keys(metafile.inputs).some((path) => resolve(path) === layout);
}

test("the phone Settings list uses the layout components", async () => {
  expect(await includesLayout("settings-phone.tsx")).toBe(true);
});

test.each([
  "agent-invite.tsx",
  "../devices/hub-rows.tsx",
  "../mesh/expired-join-row.tsx",
  "../mesh/mesh-banners.tsx",
  "../mesh/pending-row.tsx",
  "../mesh/removed-rows.tsx",
  "packs-sheet.tsx",
  "custom-key-sheet.tsx",
  "mcp-section.tsx",
  "settings-nav.tsx",
  "add-keys.tsx",
  "test-dictation.tsx",
])("%s shares row styles without loading the Settings components", async (entry) => {
  expect(await includesLayout(entry)).toBe(false);
});
