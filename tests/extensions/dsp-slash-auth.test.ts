import { afterEach, describe, expect, test } from "bun:test";
import type { DspNode } from "../../apps/web/src/dsp/document.ts";
import { cleanupHarnesses, createHarness, findAllNodes, findOneByKind, type Harness } from "./dsp-harness.ts";

afterEach(cleanupHarnesses);

const stored = [
  { providerId: "offline", type: "api_key", key: "fake-secret-key" },
  { providerId: "chatgpt-subscription", type: "oauth", access: "fake-secret-access", refresh: "fake-secret-refresh" },
];

function checkSurface(root: DspNode): void {
  const nodes = findAllNodes(root, () => true);
  expect(nodes.some((node) => JSON.stringify(node.p).includes("fake-secret"))).toBe(false);
  expect(JSON.stringify(root).includes("fake-secret")).toBe(false);
}

async function openAuth(command: string, runtime = {}): Promise<Harness> {
  const modelRuntime = {
    listCredentials: async () => stored,
    getProvider: (id: string) => (id === "chatgpt-subscription" ? { name: "ChatGPT" } : undefined),
    ...runtime,
  };
  const harness = await createHarness({
    exposeFocusedEditor: true,
    ctx: { modelRegistry: { modelRuntime, getAvailable: () => [] } },
  });
  harness.editor.setState(command, 0, command.length);
  harness.sendKey("\r", () => harness.editor.insert("\n"));
  return harness;
}

async function listOf(harness: Harness): Promise<DspNode> {
  const root = await harness.waitFor((node) => !!findOneByKind(node, "list"), "provider list");
  checkSurface(root);
  const list = findOneByKind(root, "list");
  if (!list) throw new Error("Missing provider list");
  return list;
}

function select(harness: Harness, list: DspNode, provider: string): void {
  const item = list.c.find((row) => row.p["detail"] === provider);
  if (!item) throw new Error("Missing provider");
  harness.sendEvent({ ev: "select", id: list.id, item: item.id });
}

async function button(harness: Harness, act: string) {
  const root = await harness.waitFor((node) => !!findOneByKind(node, "button"), "auth button");
  checkSurface(root);
  for (const node of findAllNodes(root, (n) => n.k === "button")) {
    const actions = node.p["actions"];
    if (!actions || typeof actions !== "object" || !("click" in actions) || typeof actions.click !== "string") continue;
    const [name, value] = actions.click.split("=");
    if (name === act) return { ev: "action", id: node.id, act, value };
  }
  throw new Error("Missing auth action");
}

async function run(harness: Harness, runtime: object, args?: string): Promise<void> {
  const command = harness.commands.get("doriterm-dsp");
  const input = args ?? harness.sent()[0]?.text.slice("/doriterm-dsp ".length);
  if (!command || !input) throw new Error("Missing dispatched command");
  await command.handler(input, { modelRegistry: { modelRuntime: runtime } });
}

async function outcome(harness: Harness, tone: string): Promise<void> {
  const root = await harness.waitFor((node) => {
    const main = findAllNodes(node, (n) => n.id === "main")[0];
    return main?.c.length === 1 && main.c[0]?.k === "text" && main.c[0].p["tone"] === tone;
  }, "single outcome notice");
  checkSurface(root);
}

describe("DSP /logout", () => {
  test("lists only stored providers by display name and type, including an unavailable provider", async () => {
    const list = await listOf(await openAuth("/logout"));
    expect(list.c.map(({ k, p }) => [k, p["label"], p["value"]])).toEqual([
      ["item", "ChatGPT", "OAuth"],
      ["item", "offline", "API key"],
    ]);
  });

  test("only a second, matching click dispatches once", async () => {
    const harness = await openAuth("/logout");
    const list = await listOf(harness);
    select(harness, list, "offline");
    const confirm = await button(harness, "logout");
    harness.sendEvent({ ...confirm, value: "chatgpt-subscription" });
    expect(harness.sent()).toEqual([]);
    harness.sendEvent(confirm);
    harness.sendEvent(confirm);
    expect(harness.sent()).toEqual([
      { text: "/doriterm-dsp logout offline", options: { expandPromptTemplates: true } },
    ]);
  });

  for (const status of ["revoked", "remote_revocation_unconfirmed"]) {
    test(`logs out only the selected provider once and reports ${status}`, async () => {
      const harness = await openAuth("/logout");
      select(harness, await listOf(harness), "chatgpt-subscription");
      harness.sendEvent(await button(harness, "logout"));
      const removed: string[] = [];
      const runtime = {
        listCredentials: async () => stored,
        logoutProvider: async (id: string) => {
          removed.push(id);
          return { notices: [], revocation: { status } };
        },
      };
      await run(harness, runtime);
      await run(harness, runtime);
      expect(removed).toEqual(["chatgpt-subscription"]);
      await outcome(harness, status === "revoked" ? "muted" : "warn");
    });
  }

  test("rejects forged rows, unconfirmed commands, substituted ids and removed credentials", async () => {
    const harness = await openAuth("/logout");
    const list = await listOf(harness);
    const removed: string[] = [];
    const runtime = {
      listCredentials: async () => stored.slice(1),
      logoutProvider: async (id: string) => {
        removed.push(id);
        return { notices: [] };
      },
    };
    harness.sendEvent({ ev: "select", id: list.id, item: "forged" });
    await run(harness, runtime, "logout chatgpt-subscription");
    select(harness, list, "offline");
    harness.sendEvent(await button(harness, "logout"));
    await run(harness, runtime, "logout forged");
    await run(harness, runtime, "logout chatgpt-subscription");
    await run(harness, runtime);
    await outcome(harness, "warn");
    expect(removed).toEqual([]);
  });

  test("an empty store yields a notice without actions", async () => {
    const harness = await openAuth("/logout", { listCredentials: async () => [] });
    await outcome(harness, "muted");
    expect(harness.sent()).toEqual([]);
  });

  test("does not publish runtime warnings or errors", async () => {
    const harness = await openAuth("/logout");
    select(harness, await listOf(harness), "offline");
    harness.sendEvent(await button(harness, "logout"));
    await run(harness, {
      listCredentials: async () => stored,
      logoutProvider: async () => ({ notices: ["fake-secret-warning"] }),
    });
    await outcome(harness, "warn");
    const failed = await openAuth("/logout", {
      listCredentials: async () => {
        throw new Error("fake-secret-error");
      },
    });
    await outcome(failed, "warn");
  });
});

for (const command of ["/login", "/login openrouter", "/logout cursor"]) {
  test(`composer Enter reaches the TUI for ${command}`, async () => {
    const harness = await openAuth(command);
    expect(harness.editor.getText()).toBe(`${command}\n`);
    expect(harness.setEditorTextCalls()).toEqual([]);
    expect(harness.sent()).toEqual([]);
  });
}
