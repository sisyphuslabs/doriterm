import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "../sdk.ts";
import { linesNaming, readGuides } from "../src/guides.ts";
import { rawOf, text } from "../src/json.ts";
import { guideArgv, guideShown } from "../surface/guide-ops.ts";
import { doritermSurface } from "../surface/index.ts";
import { mcpHandler } from "../vendor/surface/mcp.ts";
import { scratchDir } from "./support/scratch.ts";

// No core answers here, as on a machine where none runs.
const surface = () =>
  doritermSurface(connect({ hc: { socket: join(scratchDir(), "no-core.sock") } }));

const guide = async (about?: string): Promise<string> =>
  text(rawOf(await surface().ops.guide.invoke(about === undefined ? {} : { about })), "text") ?? "";

const reference = (file: string): Promise<string> =>
  Bun.file(join(import.meta.dir, "..", "..", file)).text();

describe("guide", () => {
  test("a topic is the installed reference file, byte for byte", async () => {
    expect(await guide("mesh")).toBe(await reference("references/mesh.md"));
    expect(await guide("start")).toBe(await reference("SKILL.md"));
  });

  test("a file added to the references is a topic at once", () => {
    const root = scratchDir();
    mkdirSync(join(root, "references"));
    writeFileSync(join(root, "SKILL.md"), "# Skill\n");
    writeFileSync(join(root, "references", "new.md"), "# Something new\n");

    expect(readGuides(root)).toEqual([
      { topic: "start", title: "Skill", text: "# Skill\n" },
      { topic: "new", title: "Something new", text: "# Something new\n" },
    ]);
  });

  test("every spelling of a call finds the same description, with its input and its tool", async () => {
    const [first = "", ...others] = await Promise.all(
      ["workspace.ensureSpace", "workspace ensure-space", "workspace_ensureSpace"].map(guide),
    );

    expect(first).toContain("--name <string>");
    expect(first).toContain("(required)");
    expect(first).toContain("mcp tool: workspace_ensureSpace");
    expect(first).toContain("example: bun cli.ts workspace ensure-space --name <name>\n");
    expect(new Set(others)).toEqual(new Set([first]));
  });

  test("a group lists its calls, and a call only the SDK has is found in the guides", async () => {
    expect(await guide("viewer")).toContain("viewer.select:");
    expect(await guide("dt.browser.connect()")).toContain("[browser]");
  });

  test.each([
    ["a topic", "brwoser", "browser"],
    ["a group", "workspce", "workspace"],
    ["a call", "mesh.staus", "mesh.status"],
  ])("a misspelled name of %s is refused with the nearest one", async (_kind, typed, meant) => {
    await expect(guide(typed)).rejects.toMatchObject({
      kind: "not_found",
      code: "no_guide",
      hint: expect.stringContaining(`did you mean ${meant}?`),
    });
  });

  test("a longer call that starts with the same name is another call", () => {
    const guides = [{ topic: "a", title: "A", text: "- `dt.x.openTab()`\n- `dt.x.open(url)`" }];

    expect(linesNaming(guides, "x.open")).toEqual([{ topic: "a", line: "- `dt.x.open(url)`" }]);
  });

  test("it is a read-only MCP tool", () => {
    const names = mcpHandler(surface(), { readOnly: true }).tools.map((tool) => tool.name);

    expect(names).toContain("guide");
  });
});

describe("guide on the command line", () => {
  test("bare words become the name, and other commands stay as given", () => {
    expect(guideArgv(["guide", "browser", "open"])).toEqual(["guide", "--about", "browser open"]);
    expect(guideArgv(["guide", "--help"])).toEqual(["guide", "--help"]);
    expect(guideArgv(["mesh", "status"])).toEqual(["mesh", "status"]);
  });

  test("prints the reference file and not a byte more", async () => {
    const cli = join(import.meta.dir, "..", "cli.ts");
    const run = Bun.spawn([process.execPath, cli, "guide", "mesh"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [printed, code] = await Promise.all([new Response(run.stdout).text(), run.exited]);

    expect(code).toBe(0);
    expect(printed).toBe(await reference("references/mesh.md"));
  });

  test("the text is shown, not the JSON around it", () => {
    expect(guideShown(["guide"], '{"text":"# A\\nb"}')).toBe("# A\nb");
    expect(guideShown(["mesh"], '{"text":"a"}')).toBe('{"text":"a"}');
  });
});
