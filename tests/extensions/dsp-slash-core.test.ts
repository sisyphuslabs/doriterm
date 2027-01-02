import { afterEach, describe, expect, test } from "bun:test";
import type { DspNode } from "../../apps/web/src/dsp/document.ts";
import { cleanupHarnesses, createHarness, findAllNodes, findNode, type Harness } from "./dsp-harness.ts";

afterEach(cleanupHarnesses);

const submit = (harness: Harness, text: string): void => {
  harness.editor.setState(text, 0, text.length);
  harness.sendKey("\r", () => harness.editor.insert("\n"));
};

const noticeTexts = (root: DspNode): string[] =>
  findAllNodes(root, (node) => node.k === "text" && node.id.startsWith("main/nt")).map((node) =>
    String(node.p["text"]),
  );

const waitForNotice = (harness: Harness, includes: string): Promise<DspNode> =>
  harness.waitFor((root) => noticeTexts(root).some((text) => text.includes(includes)), `a notice with "${includes}"`);

const messageEntry = (role: string, content: unknown[], extra: Record<string, unknown> = {}) => ({
  type: "message",
  message: { role, content, ...extra },
});
const userEntry = () => messageEntry("user", [{ type: "text", text: "hi" }]);
const assistantEntry = (text: string) => messageEntry("assistant", [{ type: "text", text }]);

describe("doriterm-dsp /compact", () => {
  test("refuses with fewer than two messages and never compacts", async () => {
    let compacted = 0;
    const harness = await createHarness({
      exposeFocusedEditor: true,
      ctx: {
        sessionManager: { getEntries: async () => [userEntry()], getBranch: async () => [] },
        compact: () => (compacted += 1),
      },
    });
    submit(harness, "/compact");
    await waitForNotice(harness, "Nothing to compact");
    expect(compacted).toBe(0);
  });

  test("compacts a real conversation and reports the tokens it saved", async () => {
    let options: { onComplete: (result: unknown) => void } | undefined;
    const harness = await createHarness({
      exposeFocusedEditor: true,
      ctx: {
        sessionManager: { getEntries: async () => [userEntry(), assistantEntry("ok")], getBranch: async () => [] },
        compact: (given: typeof options) => (options = given),
      },
    });
    submit(harness, "/compact");
    await waitForNotice(harness, "Compacting");
    options?.onComplete({ tokensBefore: 12_000, estimatedTokensAfter: 2000 });
    await waitForNotice(harness, "Compacted - 12K tokens down to about 2.0K");
  });

  test("reports a compaction that fails with the error's own message", async () => {
    let options: { onError: (error: Error) => void } | undefined;
    const harness = await createHarness({
      exposeFocusedEditor: true,
      ctx: {
        sessionManager: { getEntries: async () => [userEntry(), assistantEntry("ok")], getBranch: async () => [] },
        compact: (given: typeof options) => (options = given),
      },
    });
    submit(harness, "/compact");
    await waitForNotice(harness, "Compacting");
    options?.onError(new Error("no model"));
    await waitForNotice(harness, "Compaction failed: no model");
  });

  test("leaves a /compact that carries instructions to omo's own command", async () => {
    let compacted = 0;
    const harness = await createHarness({ exposeFocusedEditor: true, ctx: { compact: () => (compacted += 1) } });
    submit(harness, "/compact keep the API notes");
    expect(compacted).toBe(0);
    expect(harness.setEditorTextCalls()).not.toContain("");
  });
});

const reloadCtx = (overrides: Record<string, unknown>, calls: string[]) => ({
  isIdle: () => true,
  isCompacting: () => false,
  checkReloadVeto: async () => ({ cancelled: false }),
  requestReload: async () => {
    calls.push("reload");
  },
  ...overrides,
});

describe("doriterm-dsp /reload", () => {
  test("reloads an idle session", async () => {
    const calls: string[] = [];
    const harness = await createHarness({ exposeFocusedEditor: true, ctx: reloadCtx({}, calls) });
    submit(harness, "/reload");
    await waitForNotice(harness, "Reloading");
    expect(calls).toEqual(["reload"]);
  });

  test("waits for a running turn and for compaction instead of reloading", async () => {
    const calls: string[] = [];
    const busy = await createHarness({ exposeFocusedEditor: true, ctx: reloadCtx({ isIdle: () => false }, calls) });
    submit(busy, "/reload");
    await waitForNotice(busy, "Wait for the current response to finish before reloading.");

    const compacting = await createHarness({
      exposeFocusedEditor: true,
      ctx: reloadCtx({ isCompacting: () => true }, calls),
    });
    submit(compacting, "/reload");
    await waitForNotice(compacting, "Wait for compaction to finish before reloading.");
    expect(calls).toEqual([]);
  });

  test("shows an extension's veto reason and does not reload", async () => {
    const calls: string[] = [];
    const harness = await createHarness({
      exposeFocusedEditor: true,
      ctx: reloadCtx({ checkReloadVeto: async () => ({ cancelled: true, reason: "a hook is mid-write" }) }, calls),
    });
    submit(harness, "/reload");
    await waitForNotice(harness, "a hook is mid-write");
    expect(calls).toEqual([]);
  });

  test("reports a reload that rejects", async () => {
    const harness = await createHarness({
      exposeFocusedEditor: true,
      ctx: reloadCtx(
        {
          requestReload: async () => {
            throw new Error("config invalid");
          },
        },
        [],
      ),
    });
    submit(harness, "/reload");
    await waitForNotice(harness, "Reload failed: config invalid");
  });
});

describe("doriterm-dsp /quit and /exit", () => {
  test.each(["/quit", "/exit"])("%s shuts the session down", async (command) => {
    let shutdowns = 0;
    const harness = await createHarness({ exposeFocusedEditor: true, ctx: { shutdown: () => (shutdowns += 1) } });
    submit(harness, command);
    expect(shutdowns).toBe(1);
  });
});

const copyHarness = (entries: unknown[], copyToClipboard: (text: string) => Promise<void>) =>
  createHarness({
    exposeFocusedEditor: true,
    pi: { engine: { copyToClipboard } },
    ctx: { sessionManager: { getEntries: async () => entries, getBranch: async () => entries } },
  });

describe("doriterm-dsp /copy", () => {
  test("copies the newest assistant reply that wrote text, skipping an aborted empty one", async () => {
    const copied: string[] = [];
    const harness = await copyHarness(
      [userEntry(), assistantEntry("  first answer  "), messageEntry("assistant", [], { stopReason: "aborted" })],
      async (text) => {
        copied.push(text);
      },
    );
    submit(harness, "/copy");
    await waitForNotice(harness, "Copied last agent message to clipboard");
    expect(copied).toEqual(["first answer"]);
  });

  test("says so when no assistant has replied", async () => {
    const copied: string[] = [];
    const harness = await copyHarness([userEntry()], async (text) => {
      copied.push(text);
    });
    submit(harness, "/copy");
    await waitForNotice(harness, "No agent messages to copy yet.");
    expect(copied).toEqual([]);
  });

  test("reports a clipboard that refuses", async () => {
    const harness = await copyHarness([assistantEntry("answer")], async () => {
      throw new Error("no clipboard tool");
    });
    submit(harness, "/copy");
    await waitForNotice(harness, "no clipboard tool");
  });
});

describe("doriterm-dsp /rename and /name", () => {
  test.each(["/rename", "/name"])("%s puts the current name into the composer for editing", async (command) => {
    const harness = await createHarness({
      exposeFocusedEditor: true,
      pi: { getSessionName: () => "Billing refactor" },
    });
    submit(harness, command);
    expect(harness.setEditorTextCalls()).toContain("/rename Billing refactor");
  });

  test("starts from an empty name when the session has none", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    submit(harness, "/rename");
    expect(harness.setEditorTextCalls()).toContain("/rename ");
  });
});

describe("doriterm-dsp /trust", () => {
  class FakeTrustStore {
    static readonly saved: { agentDir: string; cwd: string; trusted: boolean }[] = [];
    static failWith: Error | undefined;
    constructor(readonly agentDir: string) {}
    getEntry(): { path: string; decision: boolean } | null {
      return { path: "/work", decision: true };
    }
    async set(cwd: string, trusted: boolean): Promise<void> {
      if (FakeTrustStore.failWith !== undefined) throw FakeTrustStore.failWith;
      FakeTrustStore.saved.push({ agentDir: this.agentDir, cwd, trusted });
    }
  }

  const trustHarness = () => {
    FakeTrustStore.saved.length = 0;
    FakeTrustStore.failWith = undefined;
    return createHarness({
      exposeFocusedEditor: true,
      pi: { engine: { ProjectTrustStore: FakeTrustStore } },
      ctx: {
        agentDir: "/agent",
        isProjectTrusted: () => false,
        sessionManager: { getEntries: async () => [], getCwd: () => "/work/project" },
      },
    });
  };

  test("shows the folder, the saved decision and the session's own state", async () => {
    const harness = await trustHarness();
    submit(harness, "/trust");
    const root = await harness.waitFor((node) => findNode(node, "slash/trust/facts") !== undefined, "trust card");
    expect(findNode(root, "slash/trust/facts")?.["items"]).toEqual([
      { k: "Folder", v: "/work/project" },
      { k: "Saved decision", v: "trusted (/work)" },
      { k: "Current session", v: "untrusted" },
    ]);
  });

  test.each([
    ["yes", true],
    ["no", false],
  ])("%s saves the decision for the session's folder and closes the card", async (choice, trusted) => {
    const harness = await trustHarness();
    submit(harness, "/trust");
    await harness.waitFor((node) => findNode(node, "slash/trust") !== undefined, "trust card");
    harness.sendEvent({ ev: "action", id: `slash/trust/${choice}`, act: "click" });
    await waitForNotice(harness, `Saved trust decision: ${trusted ? "trusted" : "untrusted"}. Restart omo`);
    expect(FakeTrustStore.saved).toEqual([{ agentDir: "/agent", cwd: "/work/project", trusted }]);
    expect(findNode(harness.root() as DspNode, "slash/trust")).toBeUndefined();
  });

  test("reports a decision that could not be saved", async () => {
    const harness = await trustHarness();
    FakeTrustStore.failWith = new Error("disk full");
    submit(harness, "/trust");
    await harness.waitFor((node) => findNode(node, "slash/trust") !== undefined, "trust card");
    harness.sendEvent({ ev: "action", id: "slash/trust/yes", act: "click" });
    await waitForNotice(harness, "Could not save trust decision: disk full");
  });

  test("ignores a click once the card is gone", async () => {
    const harness = await trustHarness();
    harness.sendEvent({ ev: "action", id: "slash/trust/yes", act: "click" });
    expect(FakeTrustStore.saved).toEqual([]);
  });
});

describe("doriterm-dsp /fallback", () => {
  const settingsCalls: string[] = [];
  const fallbackHarness = () => {
    settingsCalls.length = 0;
    let enabled = true;
    return createHarness({
      exposeFocusedEditor: true,
      ctx: {
        sessionSettings: {
          getRetryFallbackSettings: () => ({
            modelFallback: enabled,
            revertPolicy: "turn",
            chains: { "openai/gpt-5": ["anthropic/opus"], "a=b/c": ["x/y"] },
          }),
          getFallbackStatus: () => ({ active: true, currentModel: "x/y", originalSelector: "a=b/c", pinned: false }),
          setModelFallbackEnabled: async (value: boolean) => {
            enabled = value;
            settingsCalls.push(`enabled:${value}`);
          },
          setFallbackRevertPolicy: async (policy: string) => {
            settingsCalls.push(`policy:${policy}`);
          },
          removeFallbackChain: async (target: string) => {
            settingsCalls.push(`remove:${target}`);
          },
        },
      },
    });
  };

  test("shows the switch, the revert policy, the live state and every chain", async () => {
    const harness = await fallbackHarness();
    submit(harness, "/fallback");
    const root = await harness.waitFor((node) => findNode(node, "slash/fallback/facts") !== undefined, "card");
    expect(findNode(root, "slash/fallback/facts")?.["items"]).toEqual([
      { k: "Model fallback", v: "enabled" },
      { k: "Revert policy", v: "turn" },
      { k: "Live retry state", v: "active on x/y from a=b/c" },
      { k: "openai/gpt-5", v: "anthropic/opus" },
      { k: "a=b/c", v: "x/y" },
    ]);
    expect(findNode(root, "slash/fallback/policy/turn")?.["on"]).toBe(true);
  });

  test("toggles the switch and draws the card again with the new state", async () => {
    const harness = await fallbackHarness();
    submit(harness, "/fallback");
    await harness.waitFor((node) => findNode(node, "slash/fallback/toggle") !== undefined, "card");
    harness.sendEvent({ ev: "action", id: "slash/fallback/toggle", act: "click" });
    await harness.waitFor(
      (node) => findNode(node, "slash/fallback/toggle")?.["text"] === "Enable fallback",
      "card redrawn disabled",
    );
    expect(settingsCalls).toEqual(["enabled:false"]);
  });

  test("sets a revert policy, and refuses one that is not a policy", async () => {
    const harness = await fallbackHarness();
    submit(harness, "/fallback");
    await harness.waitFor((node) => findNode(node, "slash/fallback/toggle") !== undefined, "card");
    harness.sendEvent({ ev: "action", id: "slash/fallback/policy/never", act: "click" });
    harness.sendEvent({ ev: "action", id: "slash/fallback/policy/whenever", act: "click" });
    await harness.waitFor(() => settingsCalls.length > 0, "policy set");
    expect(settingsCalls).toEqual(["policy:never"]);
  });

  test("removes the chain a button names, decoded, and nothing a browser invents", async () => {
    const harness = await fallbackHarness();
    submit(harness, "/fallback");
    await harness.waitFor((node) => findNode(node, "slash/fallback/toggle") !== undefined, "card");
    harness.sendEvent({ ev: "action", id: "slash/fallback/remove/forged%2Fchain", act: "click" });
    harness.sendEvent({ ev: "action", id: `slash/fallback/remove/${encodeURIComponent("a=b/c")}`, act: "click" });
    await harness.waitFor(() => settingsCalls.length > 0, "chain removed");
    expect(settingsCalls).toEqual(["remove:a=b/c"]);
  });
});

describe("doriterm-dsp /stop", () => {
  test("a click on the card runs the stop through the extension's command, and the card closes", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    submit(harness, "/stop");
    await harness.waitFor((node) => findNode(node, "slash/stop/go") !== undefined, "stop card");
    harness.sendEvent({ ev: "action", id: "slash/stop/go", act: "click" });
    await harness.waitFor((node) => findNode(node, "slash/stop") === undefined, "card closed");
    expect(harness.sent()).toEqual([{ text: "/doriterm-dsp stop", options: { expandPromptTemplates: true } }]);
  });

  test("ends a running turn first, then stops everything and reports what stopped and what could not", async () => {
    const calls: string[] = [];
    const harness = await createHarness({ exposeFocusedEditor: true });
    const handler = harness.commands.get("doriterm-dsp")?.handler;
    await handler?.("stop", {
      isIdle: () => false,
      abort: (source: string) => calls.push(`abort:${source}`),
      waitForIdle: async () => {
        calls.push("idle");
      },
      stopSession: async (requestedBy: string) => {
        calls.push(`stop:${requestedBy}`);
        return {
          owners: [
            { stopped: [{ kind: "background_shell", id: "s1", label: "dev   server" }], failed: [] },
            { stopped: [], failed: [{ kind: "monitor", id: "m1", reason: "still attached" }] },
          ],
        };
      },
    });
    expect(calls).toEqual(["abort:user", "idle", "stop:user"]);
    await waitForNotice(
      harness,
      'Stopped 1 item(s): background shell "dev server"\nCould not stop 1 item(s):\n- monitor "m1": still attached',
    );
  });

  test("says so when the host cannot stop a session", async () => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    await harness.commands.get("doriterm-dsp")?.handler("stop", { isIdle: () => true });
    await waitForNotice(harness, "This host cannot stop a session.");
  });
});

describe("doriterm-dsp /reasoning and /efforts", () => {
  test.each(["/reasoning", "/efforts"])("%s opens the dock's thinking picker", async (command) => {
    const harness = await createHarness({ exposeFocusedEditor: true });
    submit(harness, command);
    await harness.waitFor((node) => findNode(node, "dock/bar/think")?.["open"] === true, "think picker opens");
  });
});

describe("doriterm-dsp internal command", () => {
  test("is kept out of the slash menu", async () => {
    const harness = await createHarness({
      exposeFocusedEditor: true,
      commands: [
        { name: "doriterm-dsp", description: "internal" },
        { name: "doriterm-help", description: "visible" },
      ],
    });
    for (const char of "/doriterm") harness.sendKey(char, () => harness.editor.insert(char));
    const root = await harness.waitFor((node) => findNode(node, "dock/slashmenu") !== undefined, "menu opens");
    const items = (findNode(root, "dock/slashmenu")?.["items"] ?? []) as { name: string }[];
    const names = items.map((item) => item.name);
    expect(names).toEqual(["doriterm-help"]);
  });
});
