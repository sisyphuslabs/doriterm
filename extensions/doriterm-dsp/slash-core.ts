import type { SessionEntry, SessionStopReport } from "@code-yeongyu/senpi";
import type { Node } from "./index.ts";
import { fmtTokens, isId, type CommandAction, type SlashHost, type SlashModule } from "./slash.ts";

const TRUST_ID = "slash/trust";
const FALLBACK_ID = "slash/fallback";
const STOP_ID = "slash/stop";
const REVERT_POLICIES = ["turn", "cooldown-expiry", "never"] as const;
type RevertPolicy = (typeof REVERT_POLICIES)[number];
const STOP_LABEL_CHARS = 60;

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const button = (id: string, text: string, extra: Record<string, unknown> = {}): Node => ({
  id,
  k: "button",
  p: { text, ...extra },
});
const choices = (id: string, children: Node[]): Node => ({ id, k: "row", p: { wrap: true }, c: children });
const card = (id: string, head: string, children: Node[]): Node => ({ id, k: "card", p: { head }, c: children });
const facts = (id: string, items: { k: string; v: string }[]): Node => ({ id, k: "kv", p: { items } });

/** The text of the newest assistant reply, skipping an aborted one that wrote nothing, as /copy takes it. */
const lastAssistantText = (entries: readonly SessionEntry[]): string | undefined => {
  for (const entry of entries.toReversed()) {
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const { content, stopReason } = entry.message;
    if (stopReason === "aborted" && content.length === 0) continue;
    const text = content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    return text === "" ? undefined : text;
  }
  return undefined;
};

const stopItemText = (item: { kind: string; id: string; label?: string }): string =>
  `${item.kind.replaceAll("_", " ")} "${(item.label ?? item.id).replace(/\s+/g, " ").trim().slice(0, STOP_LABEL_CHARS)}"`;

const stopSummary = (report: SessionStopReport): string => {
  const stopped = report.owners.flatMap((owner) => owner.stopped);
  const failed = report.owners.flatMap((owner) => owner.failed);
  const lines = [
    stopped.length > 0
      ? `Stopped ${stopped.length} item(s): ${stopped.map(stopItemText).join(", ")}`
      : failed.length > 0
        ? "Stopped nothing."
        : "Stopped: nothing was running.",
  ];
  if (failed.length > 0)
    lines.push(
      `Could not stop ${failed.length} item(s):`,
      ...failed.map((item) => `- ${stopItemText(item)}: ${item.reason}`),
    );
  return lines.join("\n");
};

export function createCoreSlash(host: SlashHost): SlashModule {
  const open = (node: Node): void => {
    if (host.exists(node.id)) host.remove(node.id);
    host.addCard(node);
  };

  const compact = async (): Promise<void> => {
    const ctx = host.session();
    if (ctx === null) return;
    const entries = await ctx.sessionManager.getEntries();
    if (entries.filter((entry) => entry.type === "message").length < 2) {
      host.notice("Nothing to compact (no messages yet)", "warn");
      return;
    }
    const id = host.notice("Compacting the session context\u2026");
    ctx.compact({
      onComplete: (result) => {
        const before = fmtTokens(result.tokensBefore);
        host.setText(
          id,
          result.estimatedTokensAfter === undefined
            ? `Compacted - ${before} tokens summarized`
            : `Compacted - ${before} tokens down to about ${fmtTokens(result.estimatedTokensAfter)}`,
        );
      },
      onError: (error) => host.setText(id, `Compaction failed: ${error.message}`),
    });
  };

  const reload = async (): Promise<void> => {
    const ctx = host.session();
    if (ctx === null) return;
    if (ctx.requestReload === undefined) {
      host.notice("This host cannot reload from here.", "warn");
      return;
    }
    if (!ctx.isIdle()) {
      host.notice("Wait for the current response to finish before reloading.", "warn");
      return;
    }
    if (ctx.isCompacting?.() === true) {
      host.notice("Wait for compaction to finish before reloading.", "warn");
      return;
    }
    const veto = await ctx.checkReloadVeto?.();
    if (veto?.cancelled === true) {
      host.notice(veto.reason ?? "Reload blocked by an extension.", "warn");
      return;
    }
    const id = host.notice("Reloading keybindings, extensions, skills, prompts, themes, and context files\u2026");
    await ctx.requestReload().catch((error: unknown) => host.setText(id, `Reload failed: ${errorText(error)}`));
  };

  const quit = (): void => host.session()?.shutdown();

  const copy = async (): Promise<void> => {
    const ctx = host.session();
    if (ctx === null) return;
    const text = lastAssistantText(await ctx.sessionManager.getBranch());
    if (text === undefined) {
      host.notice("No agent messages to copy yet.", "warn");
      return;
    }
    try {
      await host.pi.engine.copyToClipboard(text);
      host.notice("Copied last agent message to clipboard");
    } catch (error) {
      host.notice(errorText(error), "warn");
    }
  };

  const rename = (): void => host.setEditorText(`/rename ${host.pi.getSessionName() ?? ""}`);

  const showTrust = (): void => {
    const ctx = host.session();
    if (ctx === null) return;
    const cwd = ctx.sessionManager.getCwd();
    const saved = new host.pi.engine.ProjectTrustStore(ctx.agentDir).getEntry(cwd);
    open(
      card(TRUST_ID, "Project trust", [
        facts(`${TRUST_ID}/facts`, [
          { k: "Folder", v: cwd },
          {
            k: "Saved decision",
            v: saved === null ? "none" : `${saved.decision ? "trusted" : "untrusted"} (${saved.path})`,
          },
          { k: "Current session", v: ctx.isProjectTrusted() ? "trusted" : "untrusted" },
        ]),
        choices(`${TRUST_ID}/choices`, [
          button(`${TRUST_ID}/yes`, "Trust", { variant: "primary" }),
          button(`${TRUST_ID}/no`, "Do not trust"),
        ]),
      ]),
    );
  };

  const saveTrust = async (trusted: boolean): Promise<void> => {
    const ctx = host.session();
    if (ctx === null) return;
    host.remove(TRUST_ID);
    try {
      await new host.pi.engine.ProjectTrustStore(ctx.agentDir).set(ctx.sessionManager.getCwd(), trusted);
      host.notice(`Saved trust decision: ${trusted ? "trusted" : "untrusted"}. Restart omo for this to take effect.`);
    } catch (error) {
      host.notice(`Could not save trust decision: ${errorText(error)}`, "warn");
    }
  };

  const showFallback = (): void => {
    const ctx = host.session();
    if (ctx === null) return;
    const settings = ctx.sessionSettings.getRetryFallbackSettings();
    const status = ctx.sessionSettings.getFallbackStatus();
    const chains = Object.entries(settings.chains);
    const live = status?.active
      ? `active on ${status.currentModel ?? "unknown"} from ${status.originalSelector ?? "unknown"}${status.pinned ? " (pinned)" : ""}`
      : "inactive";
    open(
      card(FALLBACK_ID, "Model fallback", [
        facts(`${FALLBACK_ID}/facts`, [
          { k: "Model fallback", v: settings.modelFallback ? "enabled" : "disabled" },
          { k: "Revert policy", v: settings.revertPolicy },
          { k: "Live retry state", v: live },
          ...(chains.length > 0
            ? chains.map(([target, entries]) => ({ k: target, v: entries.join(", ") }))
            : [{ k: "Chains", v: "none configured" }]),
        ]),
        choices(`${FALLBACK_ID}/toggle-row`, [
          button(`${FALLBACK_ID}/toggle`, settings.modelFallback ? "Disable fallback" : "Enable fallback"),
          ...REVERT_POLICIES.map((policy) =>
            button(`${FALLBACK_ID}/policy/${policy}`, `Revert: ${policy}`, { on: settings.revertPolicy === policy }),
          ),
        ]),
        ...(chains.length > 0
          ? [
              choices(
                `${FALLBACK_ID}/remove-row`,
                chains.map(([target]) =>
                  button(`${FALLBACK_ID}/remove/${encodeURIComponent(target)}`, `Remove ${target}`),
                ),
              ),
            ]
          : []),
        {
          id: `${FALLBACK_ID}/hint`,
          k: "text",
          p: { text: "Add or edit a chain by typing /fallback <target> <fallback...>", tone: "muted" },
        },
      ]),
    );
  };

  const changeFallback = async (kind: string, arg: string): Promise<void> => {
    const ctx = host.session();
    if (ctx === null) return;
    const { sessionSettings } = ctx;
    const settings = sessionSettings.getRetryFallbackSettings();
    try {
      if (kind === "toggle") await sessionSettings.setModelFallbackEnabled(!settings.modelFallback);
      else if (kind === "policy" && REVERT_POLICIES.includes(arg as RevertPolicy))
        await sessionSettings.setFallbackRevertPolicy(arg as RevertPolicy);
      else if (kind === "remove" && Object.hasOwn(settings.chains, decodeURIComponent(arg)))
        await sessionSettings.removeFallbackChain(decodeURIComponent(arg));
      else return;
    } catch (error) {
      host.notice(`Could not change model fallback: ${errorText(error)}`, "warn");
      return;
    }
    showFallback();
  };

  const showStop = (): void =>
    open(
      card(STOP_ID, "Stop everything", [
        {
          id: `${STOP_ID}/text`,
          k: "text",
          p: {
            text: "Ends the goal, every monitor (persistent ones included), background shells and child tasks, so nothing resumes or comes back after a restart.",
            tone: "muted",
          },
        },
        choices(`${STOP_ID}/choices`, [button(`${STOP_ID}/go`, "Stop all", { variant: "primary" })]),
      ]),
    );

  const stop: CommandAction = async (ctx) => {
    const id = host.notice("Stopping\u2026");
    try {
      if (!ctx.isIdle()) {
        ctx.abort("user");
        await ctx.waitForIdle();
      }
      if (ctx.stopSession === undefined) throw new Error("This host cannot stop a session.");
      host.setText(id, stopSummary(await ctx.stopSession("user")));
    } catch (error) {
      host.setText(id, errorText(error));
    }
  };

  return {
    redirects: new Map<string, () => void>([
      ["/compact", () => void compact()],
      ["/reload", () => void reload()],
      ["/quit", quit],
      ["/exit", quit],
      ["/copy", () => void copy()],
      ["/rename", rename],
      ["/name", rename],
      ["/trust", showTrust],
      ["/fallback", showFallback],
      ["/stop", showStop],
    ]),
    event: (event) => {
      if (event["ev"] !== "action" || !isId(event["id"])) return false;
      const id = event["id"];
      if (id === `${TRUST_ID}/yes` || id === `${TRUST_ID}/no`) {
        if (host.exists(TRUST_ID)) void saveTrust(id.endsWith("/yes"));
        return true;
      }
      if (id === `${STOP_ID}/go`) {
        if (host.exists(STOP_ID)) {
          host.remove(STOP_ID);
          host.runCommand("stop");
        }
        return true;
      }
      if (id.startsWith(`${FALLBACK_ID}/`)) {
        const [kind = "", ...rest] = id.slice(FALLBACK_ID.length + 1).split("/");
        if (host.exists(FALLBACK_ID)) void changeFallback(kind, rest.join("/"));
        return true;
      }
      return false;
    },
    actions: new Map<string, CommandAction>([["stop", stop]]),
  };
}
